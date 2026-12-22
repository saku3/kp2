//! Access token for everything kp2 serves (the terminal, the file APIs, the page itself).
//!
//! kp2 binds to 127.0.0.1, but a reverse proxy (Tailscale Serve, nginx, ...) or another user on the
//! same machine can still reach it, and the terminal is a shell. So every request needs the token:
//!
//!   GET /auth?token=<token>   checks the token, sets a cookie and redirects to `/`
//!   any other request         needs that cookie, else 401
//!
//! The token is random per start, or fixed with --token / KP2_TOKEN; --no-auth turns this off.
//! Requests that change something (any method but GET/HEAD) must also pass the Origin check, so a
//! page on another site cannot use the cookie (the WebSocket upgrade does its own check in pty.rs).
use crate::{AppState, pty::origin_allowed};
use axum::{
    extract::{Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{Html, IntoResponse, Redirect, Response},
};
use serde::Deserialize;
use std::sync::Arc;

/// How long the browser keeps the cookie: 30 days. A new token (a restart without a fixed
/// token) makes the old cookie useless before that.
const COOKIE_MAX_AGE: u64 = 30 * 24 * 60 * 60;

pub struct Auth {
    /// None when started with --no-auth.
    token: Option<String>,
    /// Per port, so two kp2 on one host (cookies ignore the port) do not overwrite each other.
    cookie_name: String,
}

impl Auth {
    pub fn new(token: Option<String>, port: u16) -> Self {
        Self {
            token,
            cookie_name: format!("kp2_token_{port}"),
        }
    }

    pub fn disabled() -> Self {
        Self::new(None, 0)
    }

    pub fn enabled(&self) -> bool {
        self.token.is_some()
    }

    /// The URL to open once to sign in. With a fixed token the token itself is not printed:
    /// whoever set it knows it, and logs (journald, ...) may be readable by others.
    pub fn sign_in_hint(&self, base: &str, fixed: bool) -> Option<String> {
        let token = self.token.as_deref()?;
        Some(if fixed {
            format!("{base}/auth?token=<KP2_TOKEN>")
        } else {
            format!("{base}/auth?token={token}")
        })
    }

    /// The URL that signs this browser in, token included; the plain base URL with auth off.
    /// For opening the browser on this machine (--open), not for the log.
    pub fn sign_in_url(&self, base: &str) -> String {
        match self.token.as_deref() {
            Some(token) => format!("{base}/auth?token={token}"),
            None => format!("{base}/"),
        }
    }

    fn matches(&self, candidate: &str) -> bool {
        self.token
            .as_deref()
            .is_some_and(|t| constant_time_eq(t.as_bytes(), candidate.as_bytes()))
    }

    fn cookie_ok(&self, headers: &HeaderMap) -> bool {
        headers
            .get_all(header::COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|v| v.split(';'))
            .filter_map(|pair| pair.trim().split_once('='))
            .any(|(name, value)| name == self.cookie_name && self.matches(value))
    }
}

/// A new random token: 32 bytes from the OS, as hex.
pub fn generate_token() -> String {
    let mut buf = [0u8; 32];
    getrandom::fill(&mut buf).expect("random bytes from the OS");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// Compare without stopping at the first differing byte, so the time taken does not tell how
/// much of a guess was right.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Runs before every route: lets the request through only with the cookie (or with auth off).
pub async fn require(State(state): State<Arc<AppState>>, req: Request, next: Next) -> Response {
    let changes_state = !matches!(*req.method(), Method::GET | Method::HEAD);
    if changes_state && !origin_allowed(req.headers(), &state.allowed_origins) {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    let auth = &state.auth;
    if !auth.enabled() || req.uri().path() == "/auth" || auth.cookie_ok(req.headers()) {
        return next.run(req).await;
    }
    unauthorized(req.headers())
}

#[derive(Deserialize)]
pub struct LoginQuery {
    #[serde(default)]
    token: String,
}

/// GET /auth?token=...: with the right token, set the cookie and go to the top page.
pub async fn login(State(state): State<Arc<AppState>>, Query(q): Query<LoginQuery>) -> Response {
    let auth = &state.auth;
    if !auth.enabled() {
        return Redirect::to("/").into_response();
    }
    if !auth.matches(&q.token) {
        return (
            StatusCode::UNAUTHORIZED,
            Html(page("The token in this URL is not the one kp2 is using. If kp2 was restarted without a fixed token, open the new URL from its log.")),
        )
            .into_response();
    }
    let cookie = format!(
        "{}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age={COOKIE_MAX_AGE}",
        auth.cookie_name, q.token
    );
    let mut res = Redirect::to("/").into_response();
    res.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie).expect("cookie is ASCII"),
    );
    // The URL held the token; keep it out of the Referer of anything the next page loads.
    res.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    res
}

fn unauthorized(headers: &HeaderMap) -> Response {
    let wants_html = headers
        .get(header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.contains("text/html"));
    if wants_html {
        (
            StatusCode::UNAUTHORIZED,
            Html(page("Open the URL with the token that kp2 printed when it started (<code>/auth?token=…</code>). After that, this browser can open kp2 without it.")),
        )
            .into_response()
    } else {
        (StatusCode::UNAUTHORIZED, "kp2: not signed in").into_response()
    }
}

fn page(message: &str) -> String {
    format!(
        "<!doctype html><meta charset=utf-8><title>kp2</title>\
         <body style=\"font:15px system-ui,sans-serif;max-width:40em;margin:4em auto;padding:0 1em\">\
         <h1 style=\"font-size:20px\">kp2: sign-in needed</h1><p>{message}</p>"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_cookie(v: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, v.parse().unwrap());
        h
    }

    #[test]
    fn cookie_check() {
        let auth = Auth::new(Some("abc".into()), 5173);
        assert!(auth.cookie_ok(&with_cookie("kp2_token_5173=abc")));
        assert!(auth.cookie_ok(&with_cookie("other=1; kp2_token_5173=abc; x=y")));
        assert!(!auth.cookie_ok(&with_cookie("kp2_token_5173=abd")));
        assert!(!auth.cookie_ok(&with_cookie("kp2_token_5174=abc")));
        assert!(!auth.cookie_ok(&with_cookie("kp2_token_5173=")));
        assert!(!auth.cookie_ok(&HeaderMap::new()));
        assert!(!Auth::disabled().cookie_ok(&with_cookie("kp2_token_0=")));
    }

    #[test]
    fn sign_in_urls() {
        let auth = Auth::new(Some("abc".into()), 5173);
        let base = "http://127.0.0.1:5173";
        assert_eq!(
            auth.sign_in_url(base),
            "http://127.0.0.1:5173/auth?token=abc"
        );
        assert_eq!(
            auth.sign_in_hint(base, false).unwrap(),
            "http://127.0.0.1:5173/auth?token=abc"
        );
        assert_eq!(
            auth.sign_in_hint(base, true).unwrap(),
            "http://127.0.0.1:5173/auth?token=<KP2_TOKEN>"
        );
        assert_eq!(Auth::disabled().sign_in_url(base), "http://127.0.0.1:5173/");
        assert_eq!(Auth::disabled().sign_in_hint(base, false), None);
    }

    #[test]
    fn token_shape() {
        let t = generate_token();
        assert_eq!(t.len(), 64);
        assert!(t.bytes().all(|b| b.is_ascii_hexdigit()));
        assert_ne!(t, generate_token());
    }

    #[test]
    fn eq() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }
}
