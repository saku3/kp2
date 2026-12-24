//! Access control for everything kp2 serves (the page, the file APIs, the terminal).
//!
//! kp2 binds to 127.0.0.1, but a reverse proxy (Tailscale Serve, nginx, ...) can make it reachable,
//! and the terminal is a shell. So every request needs a sign-in cookie:
//!
//!   GET  /auth?code=<code>   one-time sign-in link (single use, 10 minutes): sets the cookie
//!   GET  /auth               sign-in form
//!   POST /auth  token=...    the form: checks the access token, sets the cookie
//!   any other request        needs the cookie: else a redirect to /auth (pages) or 401
//!
//! The long-lived access token never goes into a URL, where it would stay in the browser history,
//! proxy logs or `ps`; links carry a one-time code instead. The token is random per start, or fixed
//! with --token / KP2_TOKEN; --no-auth turns all of this off.
//!
//! Requests that change something (any method but GET/HEAD) and the terminal WebSocket must also
//! come from one of kp2's own origins (exact scheme, host and port), so no other page, including
//! one served from another port of this machine, can drive kp2 with the cookie.
//!
//! Limitation: cookies are not isolated by port (RFC 6265, 8.5). A service on another port of the
//! same host name receives the cookie if the browser is sent there. Run kp2 only where the other
//! services on that host are trusted.
use crate::AppState;
use axum::{
    Form,
    extract::{Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{Html, IntoResponse, Redirect, Response},
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

/// How long the browser keeps the cookie: 30 days. A new token (a restart without a fixed
/// token) makes the old cookie useless before that.
const COOKIE_MAX_AGE: u64 = 30 * 24 * 60 * 60;
/// How long a one-time sign-in link works if nobody uses it.
pub const CODE_TTL: Duration = Duration::from_secs(10 * 60);

pub struct Auth {
    /// None when started with --no-auth.
    token: Option<String>,
    /// Per port, so two kp2 on one host (cookies ignore the port) do not overwrite each other.
    cookie_name: String,
    /// The public URL is https: mark the cookie Secure so it is never sent over plain http.
    secure_cookie: bool,
    /// Unused one-time sign-in codes and when they expire.
    codes: Mutex<HashMap<String, Instant>>,
}

impl Auth {
    pub fn new(token: Option<String>, port: u16, secure_cookie: bool) -> Self {
        Self {
            token,
            cookie_name: format!("kp2_token_{port}"),
            secure_cookie,
            codes: Mutex::new(HashMap::new()),
        }
    }

    pub fn disabled() -> Self {
        Self::new(None, 0, false)
    }

    pub fn enabled(&self) -> bool {
        self.token.is_some()
    }

    /// The access token, for the log when it is random (a fixed one is never printed).
    pub fn token(&self) -> Option<&str> {
        self.token.as_deref()
    }

    /// A new one-time sign-in code: works once, for CODE_TTL. None with auth off.
    pub fn issue_code(&self) -> Option<String> {
        self.token.as_ref()?;
        let code = random_hex(16);
        let now = Instant::now();
        let mut codes = self.codes.lock().unwrap();
        codes.retain(|_, expires| *expires > now);
        codes.insert(code.clone(), now + CODE_TTL);
        Some(code)
    }

    /// Use up a one-time code. True only the first time, and only before it expires.
    fn redeem_code(&self, code: &str) -> bool {
        let mut codes = self.codes.lock().unwrap();
        codes
            .remove(code)
            .is_some_and(|expires| expires > Instant::now())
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

    fn set_cookie(&self, headers: &HeaderMap) -> HeaderValue {
        let via_https = headers
            .get("x-forwarded-proto")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.eq_ignore_ascii_case("https"));
        let secure = if self.secure_cookie || via_https {
            "; Secure"
        } else {
            ""
        };
        let token = self.token.as_deref().unwrap_or_default();
        HeaderValue::from_str(&format!(
            "{}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={COOKIE_MAX_AGE}{secure}",
            self.cookie_name
        ))
        .expect("cookie is ASCII")
    }
}

/// `n` random bytes from the OS, as hex.
fn random_hex(n: usize) -> String {
    let mut buf = vec![0u8; n];
    getrandom::fill(&mut buf).expect("random bytes from the OS");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// A new random access token: 32 bytes.
pub fn generate_token() -> String {
    random_hex(32)
}

/// Compare without stopping at the first differing byte, so the time taken does not tell how
/// much of a guess was right.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// The origin (`scheme://host[:port]`, lowercase, no default port, no path) of a URL or origin.
/// None if it is not http(s).
pub fn origin_of(url: &str) -> Option<String> {
    let url = url.trim().to_ascii_lowercase();
    let (scheme, rest) = url.split_once("://")?;
    let default_port = match scheme {
        "http" => ":80",
        "https" => ":443",
        _ => return None,
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() {
        return None;
    }
    let host = host.strip_suffix(default_port).unwrap_or(host);
    Some(format!("{scheme}://{host}"))
}

/// kp2's own origins: where it is served directly, the public URL, and --allowed-origin.
pub fn own_origins(port: u16, public_url: &str, extra: &[String]) -> Vec<String> {
    let mut origins = vec![
        format!("http://127.0.0.1:{port}"),
        format!("http://localhost:{port}"),
    ];
    origins.extend(
        std::iter::once(public_url)
            .chain(extra.iter().map(String::as_str))
            .filter_map(origin_of),
    );
    origins.sort();
    origins.dedup();
    origins
}

/// The request comes from a page on one of `allowed` (exact match), or from no page at all: a
/// browser always sends Origin on these requests, so a missing one is a non-browser client, which
/// still needs the cookie.
pub fn origin_allowed(headers: &HeaderMap, allowed: &[String]) -> bool {
    let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) else {
        return true;
    };
    origin_of(origin).is_some_and(|o| allowed.contains(&o))
}

/// Runs before every route.
pub async fn require(State(state): State<Arc<AppState>>, req: Request, next: Next) -> Response {
    let checks_origin =
        req.uri().path() == "/ws" || !matches!(*req.method(), Method::GET | Method::HEAD);
    if checks_origin && !origin_allowed(req.headers(), &state.allowed_origins) {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    let auth = &state.auth;
    if !auth.enabled() || req.uri().path() == "/auth" || auth.cookie_ok(req.headers()) {
        return next.run(req).await;
    }
    let wants_page = req.method() == Method::GET
        && req
            .headers()
            .get(header::ACCEPT)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.contains("text/html"));
    if wants_page {
        Redirect::to("/auth").into_response()
    } else {
        (StatusCode::UNAUTHORIZED, "kp2: not signed in").into_response()
    }
}

#[derive(Deserialize)]
pub struct LinkQuery {
    code: Option<String>,
}

/// GET /auth: a one-time link (?code=...) signs in; without a code, the sign-in form.
pub async fn login_page(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<LinkQuery>,
) -> Response {
    let auth = &state.auth;
    if !auth.enabled() {
        return Redirect::to("/").into_response();
    }
    match q.code {
        Some(code) if auth.redeem_code(&code) => signed_in(auth, &headers),
        Some(_) => form(
            StatusCode::UNAUTHORIZED,
            "This sign-in link was already used or has expired. Enter the access token, or get a new link.",
        ),
        None if auth.cookie_ok(&headers) => Redirect::to("/").into_response(),
        None => form(StatusCode::OK, ""),
    }
}

#[derive(Deserialize)]
pub struct TokenForm {
    #[serde(default)]
    token: String,
}

/// POST /auth: the sign-in form. The Origin check in `require` keeps other sites from posting it.
pub async fn login_form(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Form(f): Form<TokenForm>,
) -> Response {
    let auth = &state.auth;
    if !auth.enabled() {
        return Redirect::to("/").into_response();
    }
    if auth.matches(f.token.trim()) {
        signed_in(auth, &headers)
    } else {
        form(StatusCode::UNAUTHORIZED, "That is not kp2's access token.")
    }
}

fn signed_in(auth: &Auth, headers: &HeaderMap) -> Response {
    // 303: after the POST, the browser loads `/` with GET.
    let mut res = Redirect::to("/").into_response();
    let h = res.headers_mut();
    h.insert(header::SET_COOKIE, auth.set_cookie(headers));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    res
}

fn form(status: StatusCode, error: &str) -> Response {
    let error = if error.is_empty() {
        String::new()
    } else {
        format!("<p style=\"color:#cf222e\">{error}</p>")
    };
    let html = format!(
        "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\">\
         <title>kp2: sign in</title>\
         <body style=\"font:15px system-ui,sans-serif;max-width:32em;margin:4em auto;padding:0 1em\">\
         <h1 style=\"font-size:20px\">kp2: sign in</h1>{error}\
         <p>Open the sign-in link that kp2 printed when it started, or enter the access token \
         (the token in kp2's log, or <code>KP2_TOKEN</code>).</p>\
         <form method=post action=/auth>\
         <input type=hidden name=username value=kp2 autocomplete=username>\
         <input type=password name=token autocomplete=current-password autofocus required \
         style=\"width:100%;font:inherit;padding:6px;box-sizing:border-box\" aria-label=\"Access token\">\
         <p><button type=submit style=\"font:inherit;padding:4px 14px\">Sign in</button></p>\
         </form>"
    );
    let mut res = (status, Html(html)).into_response();
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(name: header::HeaderName, v: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(name, v.parse().unwrap());
        h
    }

    #[test]
    fn cookie_check() {
        let auth = Auth::new(Some("abc".into()), 5173, false);
        let c = |v| with(header::COOKIE, v);
        assert!(auth.cookie_ok(&c("kp2_token_5173=abc")));
        assert!(auth.cookie_ok(&c("other=1; kp2_token_5173=abc; x=y")));
        assert!(!auth.cookie_ok(&c("kp2_token_5173=abd")));
        assert!(!auth.cookie_ok(&c("kp2_token_5174=abc")));
        assert!(!auth.cookie_ok(&c("kp2_token_5173=")));
        assert!(!auth.cookie_ok(&HeaderMap::new()));
        assert!(!Auth::disabled().cookie_ok(&c("kp2_token_0=")));
    }

    #[test]
    fn secure_cookie() {
        let plain = Auth::new(Some("abc".into()), 5173, false);
        let https = Auth::new(Some("abc".into()), 5173, true);
        let none = HeaderMap::new();
        let proxied = with(
            header::HeaderName::from_static("x-forwarded-proto"),
            "https",
        );
        assert!(!plain.set_cookie(&none).to_str().unwrap().contains("Secure"));
        assert!(
            plain
                .set_cookie(&proxied)
                .to_str()
                .unwrap()
                .ends_with("; Secure")
        );
        assert!(
            https
                .set_cookie(&none)
                .to_str()
                .unwrap()
                .ends_with("; Secure")
        );
    }

    #[test]
    fn one_time_codes() {
        let auth = Auth::new(Some("abc".into()), 5173, false);
        let code = auth.issue_code().unwrap();
        assert_eq!(code.len(), 32);
        assert!(!auth.redeem_code("nope"));
        assert!(auth.redeem_code(&code));
        assert!(!auth.redeem_code(&code), "a code works only once");
        let old = auth.issue_code().unwrap();
        auth.codes
            .lock()
            .unwrap()
            .insert(old.clone(), Instant::now());
        assert!(!auth.redeem_code(&old), "an expired code does not work");
        assert_eq!(Auth::disabled().issue_code(), None);
    }

    #[test]
    fn origins() {
        assert_eq!(
            origin_of("https://Host.example:443/x?y").unwrap(),
            "https://host.example"
        );
        assert_eq!(
            origin_of("http://127.0.0.1:5173/").unwrap(),
            "http://127.0.0.1:5173"
        );
        assert_eq!(
            origin_of("http://a.example:80").unwrap(),
            "http://a.example"
        );
        assert_eq!(origin_of("ftp://a.example"), None);
        assert_eq!(origin_of("https://"), None);

        let own = own_origins(
            7681,
            "http://127.0.0.1:5173",
            &[
                "https://handson.example.com/".to_string(),
                " https://b.example.com".to_string(),
            ],
        );
        let o = |v| with(header::ORIGIN, v);
        assert!(origin_allowed(&HeaderMap::new(), &own));
        assert!(origin_allowed(&o("http://127.0.0.1:7681"), &own));
        assert!(origin_allowed(&o("http://localhost:7681"), &own));
        assert!(origin_allowed(&o("http://127.0.0.1:5173"), &own));
        assert!(origin_allowed(&o("https://handson.example.com"), &own));
        assert!(origin_allowed(&o("https://b.example.com"), &own));
        // another port of this machine is another origin
        assert!(!origin_allowed(&o("http://127.0.0.1:8080"), &own));
        assert!(!origin_allowed(&o("http://localhost:5174"), &own));
        assert!(!origin_allowed(&o("http://handson.example.com"), &own));
        assert!(!origin_allowed(
            &o("https://handson.example.com.evil.test"),
            &own
        ));
        assert!(!origin_allowed(&o("null"), &own));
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
