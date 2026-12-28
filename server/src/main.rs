//! kp2: a Markdown guide, a browser terminal and (optionally) a browser VS Code, served from one
//! local binary. Binds to 127.0.0.1 only.
//!
//! Every route needs the sign-in cookie, and changes need one of kp2's own origins (auth.rs).
//!
//! Routes
//!   GET/POST /auth                 sign in: one-time link or the access token form (auth.rs)
//!   GET  /ws                       terminal (WebSocket wire protocol, see pty.rs)
//!   GET  /api/docs, /api/doc       markdown (and its images) from any local folder (docs.rs)
//!   GET  /api/code                a source file of the workspace, for embedded lines (code.rs)
//!   GET/PUT /api/favorites         pinned folders / documents (favorites.rs)
//!   GET  /api/editor, POST /api/open   code-server integration (editor.rs)
//!   GET  /api/events               server-sent events: docs:changed, favorites:changed
//!   /*                             the built frontend (../dist, embedded)
mod auth;
mod code;
mod docs;
mod editor;
mod events;
mod favorites;
mod pty;
mod util;

use axum::{
    Router,
    http::{StatusCode, Uri, header},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use clap::Parser;
use rust_embed::RustEmbed;
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tokio_util::sync::CancellationToken;

#[derive(Parser, Debug)]
#[command(
    name = "kp2",
    version,
    about = "Markdown guide + browser terminal + editor, from one local binary"
)]
struct Cli {
    /// Port to listen on (always bound to 127.0.0.1).
    #[arg(long, default_value_t = 5173)]
    port: u16,
    /// Default markdown folder (any other folder can be opened from the UI).
    #[arg(long, env = "DOCS_DIR", default_value = "docs")]
    docs: PathBuf,
    /// Folder the terminal starts in and code-server opens. Defaults to the current directory.
    #[arg(long, env = "KP2_WORKSPACE")]
    workspace: Option<PathBuf>,
    /// Do not start code-server even if it is installed.
    #[arg(long)]
    no_editor: bool,
    /// Port for code-server (bound to 127.0.0.1).
    #[arg(long, default_value_t = 7682)]
    editor_port: u16,
    /// Extra origin (scheme://host[:port]) allowed to open the terminal, e.g. a reverse proxy
    /// in front of kp2. Repeat the flag or separate with commas.
    #[arg(
        long = "allowed-origin",
        env = "KP2_ALLOWED_ORIGINS",
        value_delimiter = ','
    )]
    allowed_origins: Vec<String>,
    /// URL the browser loads code-server from, e.g. `/code/` when a reverse proxy forwards that
    /// path to the editor port. Defaults to http://127.0.0.1:<editor-port>/.
    #[arg(long, env = "KP2_EDITOR_URL")]
    editor_url: Option<String>,
    /// Access token, instead of a new random one per start. Keeps the sign-in cookie valid across
    /// restarts. Prefer the env var: a command-line argument is visible to other users in `ps`.
    #[arg(long, env = "KP2_TOKEN", hide_env_values = true)]
    token: Option<String>,
    /// Serve without the access token. Anyone who can reach the port gets a shell.
    #[arg(long, conflicts_with = "token")]
    no_auth: bool,
    /// Base URL the browser opens kp2 at, e.g. the reverse proxy's https://host/ or the Vite dev
    /// server: used for the sign-in link, accepted as an origin, and https makes the cookie Secure.
    /// Defaults to http://127.0.0.1:<port>.
    #[arg(long, env = "KP2_PUBLIC_URL")]
    public_url: Option<String>,
    /// Open kp2 in the default browser once it is listening, already signed in (a one-time
    /// sign-in link). Uses `open` on macOS and `xdg-open` elsewhere.
    #[arg(long)]
    open: bool,
}

#[derive(RustEmbed)]
#[folder = "../dist/"]
struct Assets;

pub struct AppState {
    pub auth: auth::Auth,
    pub docs_default: PathBuf,
    pub workspace: PathBuf,
    pub allowed_origins: Vec<String>,
    pub favorites_file: PathBuf,
    pub editor: editor::Editor,
    pub events: events::Hub,
    pub watcher: docs::Watcher,
    /// Cancelled when the server is shutting down; long-lived responses (SSE) end on it so
    /// graceful shutdown does not wait for them forever.
    pub shutdown: CancellationToken,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_target(false)
        .compact()
        .init();
    let cli = Cli::parse();

    // A fixed token goes into a cookie as is; keep it to characters that need no escaping.
    if let Some(t) = &cli.token {
        let ok_chars = t
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b));
        if t.len() < 16 || !ok_chars {
            eprintln!(
                "kp2: --token / KP2_TOKEN must be at least 16 characters of A-Z a-z 0-9 - . _ ~ (e.g. `openssl rand -hex 32`)"
            );
            std::process::exit(2);
        }
    }
    let public_url = cli
        .public_url
        .clone()
        .unwrap_or_else(|| format!("http://127.0.0.1:{}", cli.port));
    let public_url = public_url.trim_end_matches('/').to_string();
    if auth::origin_of(&public_url).is_none() {
        eprintln!("kp2: --public-url / KP2_PUBLIC_URL must be an http:// or https:// URL");
        std::process::exit(2);
    }
    let fixed_token = cli.token.is_some();
    let auth = if cli.no_auth {
        auth::Auth::disabled()
    } else {
        auth::Auth::new(
            Some(cli.token.unwrap_or_else(auth::generate_token)),
            cli.port,
            public_url.starts_with("https://"),
        )
    };
    let allowed_origins = auth::own_origins(cli.port, &public_url, &cli.allowed_origins);

    let workspace = util::absolute(
        cli.workspace
            .unwrap_or_else(|| std::env::current_dir().expect("cwd")),
    );
    let docs_default = util::absolute(cli.docs);
    let favorites_file = favorites::favorites_file();
    let events = events::Hub::new();
    let watcher = docs::Watcher::new(events.clone()).expect("file watcher");
    watcher.watch_favorites(&favorites_file);
    let editor =
        editor::Editor::start(cli.editor_port, cli.editor_url, &workspace, !cli.no_editor).await;

    let state = Arc::new(AppState {
        auth,
        docs_default: docs_default.clone(),
        workspace: workspace.clone(),
        allowed_origins,
        favorites_file: favorites_file.clone(),
        editor,
        events,
        watcher,
        shutdown: CancellationToken::new(),
    });

    let app = router(state.clone());

    let addr = SocketAddr::from(([127, 0, 0, 1], cli.port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .unwrap_or_else(|e| panic!("cannot bind {addr}: {e}"));
    tracing::info!("kp2 on http://{addr}/");
    tracing::info!("docs:      {}", docs_default.display());
    tracing::info!("workspace: {}", workspace.display());
    tracing::info!("favorites: {}", favorites_file.display());
    let auth = &state.auth;
    match (auth.token(), fixed_token) {
        (None, _) => tracing::warn!(
            "auth:      off (--no-auth): anyone who can reach this port gets a shell"
        ),
        // The fixed token is never printed: whoever set it knows it, and logs (journald, ...)
        // may be readable by others.
        (Some(_), true) => tracing::info!("sign in:   {public_url}/auth (enter KP2_TOKEN)"),
        (Some(token), false) => {
            let code = auth.issue_code().unwrap_or_default();
            tracing::info!("sign in:   {public_url}/auth?code={code} (one-time link, 10 minutes)");
            tracing::info!("token:     {token} (for the form at {public_url}/auth)");
        }
    }
    if cli.open {
        let url = match auth.issue_code() {
            Some(code) => format!("{public_url}/auth?code={code}"),
            None => format!("{public_url}/"),
        };
        open_browser(&url);
    }
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown(state.clone()))
        .await
        .expect("server");
    state.editor.stop().await;
}

/// All routes, behind the access check (auth.rs).
fn router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/auth", get(auth::login_page).post(auth::login_form))
        .route("/ws", get(pty::ws_handler))
        .route("/api/docs", get(docs::list))
        .route("/api/doc", get(docs::read))
        .route("/api/code", get(code::read))
        .route(
            "/api/favorites",
            get(favorites::get_all).put(favorites::put_all),
        )
        .route("/api/editor", get(editor::info))
        .route("/api/open", post(editor::open))
        .route("/api/events", get(events::sse))
        .fallback(static_handler)
        .layer(middleware::from_fn_with_state(state.clone(), auth::require))
        .with_state(state)
}

/// Open `url` in the default browser (--open). The listener is already bound, so the page loads.
/// A failure is only logged: kp2 keeps serving and the URL is in the log above.
fn open_browser(url: &str) {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    match std::process::Command::new(opener)
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
    {
        // Reap the opener in the background; `open` / `xdg-open` return quickly.
        Ok(mut child) => {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
        }
        Err(e) => tracing::warn!("--open: cannot run {opener}: {e}"),
    }
}

/// Ctrl-C or SIGTERM ends the server; the code-server child is stopped explicitly because
/// kill_on_drop does not run when the process is killed by a signal.
async fn shutdown(state: Arc<AppState>) {
    let ctrl_c = tokio::signal::ctrl_c();
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("SIGTERM handler");
        tokio::select! { _ = ctrl_c => {}, _ = term.recv() => {} }
    }
    #[cfg(not(unix))]
    {
        let _ = ctrl_c.await;
    }
    tracing::info!("shutting down");
    // End the open SSE streams: with_graceful_shutdown waits for in-flight responses, and
    // an EventSource connection would otherwise keep the process alive until the tab closes.
    state.shutdown.cancel();
    state.editor.stop().await;
}

/// Serve the embedded frontend; unknown paths fall back to index.html (single page app).
async fn static_handler(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    // `served` is the asset actually returned, so the SPA fallback gets index.html's MIME type
    // rather than a guess from an extension-less route.
    let (served, file) = match Assets::get(path) {
        Some(f) => (path, Some(f)),
        None if !path.contains('.') => ("index.html", Assets::get("index.html")),
        None => (path, None),
    };
    match file {
        Some(f) => {
            let mime = mime_guess::from_path(served).first_or_octet_stream();
            ([(header::CONTENT_TYPE, mime.as_ref())], f.data).into_response()
        }
        None if path == "index.html" => (
            StatusCode::NOT_FOUND,
            "frontend not built: run `npm run build`",
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    //! The access check over HTTP, through the real router.
    use super::*;
    use axum::{
        body::Body,
        http::{Request, header::HeaderName},
    };
    use tower::ServiceExt;

    const TOKEN: &str = "test-token-0123456789";
    const OWN: &str = "http://127.0.0.1:7681";
    const DEV: &str = "http://127.0.0.1:5173";
    const OTHER_PORT: &str = "http://127.0.0.1:8080";

    async fn state(auth: auth::Auth) -> Arc<AppState> {
        let tmp = std::env::temp_dir();
        let events = events::Hub::new();
        Arc::new(AppState {
            auth,
            docs_default: tmp.clone(),
            workspace: tmp.clone(),
            allowed_origins: auth::own_origins(7681, DEV, &[]),
            favorites_file: tmp.join("kp2-test-favorites.json"),
            editor: editor::Editor::start(0, None, &tmp, false).await,
            watcher: docs::Watcher::new(events.clone()).unwrap(),
            events,
            shutdown: CancellationToken::new(),
        })
    }

    async fn signed_in_state(secure: bool) -> Arc<AppState> {
        state(auth::Auth::new(Some(TOKEN.into()), 7681, secure)).await
    }

    fn cookie() -> String {
        format!("kp2_token_7681={TOKEN}")
    }

    async fn send(state: &Arc<AppState>, req: Request<Body>) -> Response {
        router(state.clone()).oneshot(req).await.unwrap()
    }

    fn get(uri: &str, headers: &[(HeaderName, &str)]) -> Request<Body> {
        let mut b = Request::get(uri);
        for (k, v) in headers {
            b = b.header(k, *v);
        }
        b.body(Body::empty()).unwrap()
    }

    fn ws(headers: &[(HeaderName, &str)]) -> Request<Body> {
        let mut all = vec![
            (header::CONNECTION, "upgrade"),
            (header::UPGRADE, "websocket"),
            (header::SEC_WEBSOCKET_VERSION, "13"),
            (header::SEC_WEBSOCKET_KEY, "dGhlIHNhbXBsZSBub25jZQ=="),
        ];
        all.extend_from_slice(headers);
        get("/ws", &all)
    }

    fn post_token(token: &str, origin: &str) -> Request<Body> {
        Request::post("/auth")
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .header(header::ORIGIN, origin)
            .body(Body::from(format!("token={token}")))
            .unwrap()
    }

    fn set_cookie(res: &Response) -> &str {
        res.headers()
            .get(header::SET_COOKIE)
            .map(|v| v.to_str().unwrap())
            .unwrap_or("")
    }

    #[tokio::test]
    async fn requests_without_the_cookie_are_refused() {
        let s = signed_in_state(false).await;
        let res = send(&s, get("/api/editor", &[])).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        let res = send(&s, get("/", &[(header::ACCEPT, "text/html")])).await;
        assert_eq!(res.status(), StatusCode::SEE_OTHER);
        assert_eq!(res.headers()[header::LOCATION], "/auth");
        let res = send(&s, ws(&[])).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        let res = send(
            &s,
            get("/api/editor", &[(header::COOKIE, "kp2_token_7681=wrong")]),
        )
        .await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn workspace_files_are_served_as_plain_text() {
        let s = signed_in_state(false).await;
        let c = cookie();
        let name = format!("kp2-test-{}.html", std::process::id());
        let file = s.workspace.join(&name);
        std::fs::write(&file, "<script></script>").unwrap();
        let uri = format!("/api/code?file={name}");
        let unsigned = send(&s, get(&uri, &[])).await;
        let res = send(&s, get(&uri, &[(header::COOKIE, &c)])).await;
        std::fs::remove_file(&file).unwrap();
        assert_eq!(unsigned.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers()[header::CONTENT_TYPE],
            "text/plain; charset=utf-8"
        );
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        let res = send(
            &s,
            get("/api/code?file=/etc/passwd", &[(header::COOKIE, &c)]),
        )
        .await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
    }

    /// A trailing space is part of the name, both for embedding a file and for opening it.
    #[tokio::test]
    async fn embedding_and_opening_mean_the_same_file() {
        let s = signed_in_state(false).await;
        let c = cookie();
        let name = format!("kp2-test-space-{} ", std::process::id());
        let file = s.workspace.join(&name);
        std::fs::write(&file, "x").unwrap();
        let mut found = Vec::new();
        for name in [name.as_str(), name.trim_end()] {
            let uri = format!("/api/code?file={}", util::percent_encode(name));
            let code = send(&s, get(&uri, &[(header::COOKIE, &c)])).await;
            let req = Request::post("/api/open")
                .header(header::COOKIE, &c)
                .header(header::ORIGIN, OWN)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(serde_json::json!({ "file": name }).to_string()))
                .unwrap();
            found.push((code.status(), send(&s, req).await.status()));
        }
        std::fs::remove_file(&file).unwrap();
        // No editor runs in the tests: 503 means that the file was found.
        assert_eq!(
            found,
            [
                (StatusCode::OK, StatusCode::SERVICE_UNAVAILABLE),
                (StatusCode::NOT_FOUND, StatusCode::NOT_FOUND),
            ]
        );
    }

    #[tokio::test]
    async fn requests_with_the_cookie_pass() {
        let s = signed_in_state(false).await;
        let c = cookie();
        let res = send(&s, get("/api/editor", &[(header::COOKIE, &c)])).await;
        assert_eq!(res.status(), StatusCode::OK);
        // The upgrade itself needs a real connection; here it only has to get past the check.
        let res = send(&s, ws(&[(header::COOKIE, &c), (header::ORIGIN, OWN)])).await;
        assert_ne!(res.status(), StatusCode::UNAUTHORIZED);
        assert_ne!(res.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn pages_on_another_port_cannot_use_the_cookie() {
        let s = signed_in_state(false).await;
        let c = cookie();
        let res = send(
            &s,
            ws(&[(header::COOKIE, &c), (header::ORIGIN, OTHER_PORT)]),
        )
        .await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
        let req = Request::put("/api/favorites")
            .header(header::COOKIE, &c)
            .header(header::ORIGIN, OTHER_PORT)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap();
        assert_eq!(send(&s, req).await.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            send(&s, post_token(TOKEN, OTHER_PORT)).await.status(),
            StatusCode::FORBIDDEN
        );
    }

    #[tokio::test]
    async fn one_time_link_signs_in_once() {
        let s = signed_in_state(false).await;
        let code = s.auth.issue_code().unwrap();
        let uri = format!("/auth?code={code}");
        let res = send(&s, get(&uri, &[])).await;
        assert_eq!(res.status(), StatusCode::SEE_OTHER);
        assert_eq!(res.headers()[header::LOCATION], "/");
        let sc = set_cookie(&res);
        assert!(sc.starts_with(&cookie()), "{sc}");
        assert!(
            sc.contains("HttpOnly") && sc.contains("SameSite=Lax"),
            "{sc}"
        );
        assert!(!sc.contains("Secure"), "{sc}");
        let res = send(&s, get(&uri, &[])).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        let res = send(&s, get("/auth?code=nope", &[])).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        // The long-lived token is not accepted in the URL.
        let res = send(&s, get(&format!("/auth?token={TOKEN}"), &[])).await;
        assert_eq!(res.status(), StatusCode::OK);
        assert!(set_cookie(&res).is_empty());
    }

    #[tokio::test]
    async fn form_signs_in_with_the_token() {
        let s = signed_in_state(false).await;
        let res = send(&s, get("/auth", &[])).await;
        assert_eq!(res.status(), StatusCode::OK);
        let res = send(&s, post_token("wrong", DEV)).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        assert!(set_cookie(&res).is_empty());
        let res = send(&s, post_token(TOKEN, DEV)).await;
        assert_eq!(res.status(), StatusCode::SEE_OTHER);
        assert!(set_cookie(&res).starts_with(&cookie()));
    }

    #[tokio::test]
    async fn https_makes_the_cookie_secure() {
        let s = signed_in_state(true).await;
        let res = send(&s, post_token(TOKEN, DEV)).await;
        assert!(set_cookie(&res).ends_with("; Secure"));
        let s = signed_in_state(false).await;
        let req = Request::post("/auth")
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .header("x-forwarded-proto", "https")
            .body(Body::from(format!("token={TOKEN}")))
            .unwrap();
        assert!(set_cookie(&send(&s, req).await).ends_with("; Secure"));
    }

    #[tokio::test]
    async fn no_auth_lets_everything_through() {
        let s = state(auth::Auth::disabled()).await;
        let res = send(&s, get("/api/editor", &[])).await;
        assert_eq!(res.status(), StatusCode::OK);
        let res = send(&s, get("/auth", &[])).await;
        assert_eq!(res.headers()[header::LOCATION], "/");
        // The origin check still applies.
        let res = send(&s, ws(&[(header::ORIGIN, OTHER_PORT)])).await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
    }
}
