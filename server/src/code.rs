//! Source files of the workspace, for the lines a runbook embeds with `<vscode:path#L10-L30>`.
use crate::{
    AppState,
    util::{ApiError, workspace_path},
};
use axum::{
    extract::{Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::io::AsyncReadExt;

/// The same limit as for files quoted from GitHub (src/github.ts).
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Deserialize)]
pub struct CodeQuery {
    file: String,
}

/// The real path of `file`, which is relative to the workspace or absolute. Both sides are
/// canonicalized before comparing, so a symlink cannot lead out of the workspace, and a workspace
/// that is itself reached through a symlink (`/tmp` on macOS) still contains its files.
///
/// ".." is resolved lexically first (`workspace_path`), as when the file is opened in the editor.
async fn resolve(workspace: &Path, file: &str) -> Result<PathBuf, ApiError> {
    if file.is_empty() || file.contains('\0') {
        return Err(ApiError::bad("Invalid file name"));
    }
    let given = workspace_path(workspace, file);
    let root = tokio::fs::canonicalize(workspace)
        .await
        .map_err(|e| ApiError::internal(format!("Cannot read the workspace: {e}")))?;
    let full = tokio::fs::canonicalize(&given)
        .await
        .map_err(|e| read_error(&given, &e))?;
    if !full.starts_with(&root) {
        return Err(ApiError(
            StatusCode::FORBIDDEN,
            format!("Outside the workspace: {}", given.display()),
        ));
    }
    Ok(full)
}

fn read_error(path: &Path, e: &std::io::Error) -> ApiError {
    match e.kind() {
        std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory => {
            ApiError::not_found(format!("Not found: {}", path.display()))
        }
        std::io::ErrorKind::PermissionDenied => ApiError(
            StatusCode::FORBIDDEN,
            format!("Permission denied: {}", path.display()),
        ),
        _ => ApiError::internal(format!("Cannot read {}: {e}", path.display())),
    }
}

async fn read_limited(path: &Path) -> Result<Vec<u8>, ApiError> {
    // Checked before opening: opening a named pipe would wait for a writer.
    let meta = tokio::fs::metadata(path)
        .await
        .map_err(|e| read_error(path, &e))?;
    if !meta.is_file() {
        return Err(ApiError::bad(format!("Not a file: {}", path.display())));
    }
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|e| read_error(path, &e))?;
    let mut data = Vec::new();
    // Limited while reading, as the file may be growing.
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut data)
        .await
        .map_err(|e| read_error(path, &e))?;
    if data.len() as u64 > MAX_FILE_BYTES {
        return Err(ApiError(
            StatusCode::PAYLOAD_TOO_LARGE,
            format!("Larger than 5 MiB: {}", path.display()),
        ));
    }
    Ok(data)
}

/// GET /api/code?file=<path> -> the file as plain text. The client picks the lines: it also needs
/// the ones above them, to colour the code.
pub async fn read(
    State(state): State<Arc<AppState>>,
    Query(q): Query<CodeQuery>,
) -> Result<Response, ApiError> {
    let path = resolve(&state.workspace, &q.file).await?;
    let data = read_limited(&path).await?;
    Ok((
        [
            // Always plain text, so an HTML or SVG file never runs as a page of this origin.
            (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CONTENT_SECURITY_POLICY, "sandbox"),
        ],
        data,
    )
        .into_response())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

    /// A temporary folder holding `ws/` (the workspace) and `ws-other/` (outside it).
    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("kp2-code-test-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(dir.join("ws/src")).unwrap();
            fs::create_dir_all(dir.join("ws-other")).unwrap();
            fs::write(dir.join("ws/src/main.rs"), "fn main() {}\n").unwrap();
            fs::write(dir.join("ws-other/secret"), "secret").unwrap();
            Self(dir)
        }
        fn ws(&self) -> PathBuf {
            self.0.join("ws")
        }
        fn real(&self, rel: &str) -> PathBuf {
            fs::canonicalize(self.0.join(rel)).unwrap()
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    async fn status(ws: &Path, file: &str) -> StatusCode {
        match resolve(ws, file).await {
            Ok(p) => panic!("{file} was allowed: {}", p.display()),
            Err(e) => e.0,
        }
    }

    #[tokio::test]
    async fn files_inside_the_workspace() {
        let d = Dir::new("inside");
        let ws = d.ws();
        let main = d.real("ws/src/main.rs");
        let absolute = ws.join("src/main.rs");
        for file in [
            "src/main.rs",
            "./src/../src/main.rs",
            absolute.to_str().unwrap(),
            main.to_str().unwrap(),
        ] {
            assert_eq!(resolve(&ws, file).await.ok(), Some(main.clone()), "{file}");
        }
        symlink("src/main.rs", ws.join("link.rs")).unwrap();
        assert_eq!(resolve(&ws, "link.rs").await.ok(), Some(main));
    }

    #[tokio::test]
    async fn files_outside_the_workspace_are_refused() {
        let d = Dir::new("outside");
        let ws = d.ws();
        let absolute = d.0.join("ws-other/secret");
        symlink(&absolute, ws.join("file-link")).unwrap();
        symlink(d.0.join("ws-other"), ws.join("dir-link")).unwrap();
        for file in [
            "../ws-other/secret",
            "src/../../ws-other/secret",
            absolute.to_str().unwrap(),
            "file-link",
            "dir-link/secret",
        ] {
            assert_eq!(status(&ws, file).await, StatusCode::FORBIDDEN, "{file}");
        }
        assert_eq!(status(&ws, "nope.rs").await, StatusCode::NOT_FOUND);
        assert_eq!(status(&ws, "").await, StatusCode::BAD_REQUEST);
        assert_eq!(status(&ws, "a\0b").await, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn a_workspace_behind_a_symlink() {
        let d = Dir::new("symlink");
        let alias = d.0.join("alias");
        symlink(d.ws(), &alias).unwrap();
        let main = d.real("ws/src/main.rs");
        for file in ["src/main.rs", main.to_str().unwrap()] {
            assert_eq!(
                resolve(&alias, file).await.ok(),
                Some(main.clone()),
                "{file}"
            );
        }
        // The alias is also a valid way to name a file when the workspace is the real folder.
        let via_alias = alias.join("src/main.rs");
        let found = resolve(&d.ws(), via_alias.to_str().unwrap()).await;
        assert_eq!(found.ok(), Some(main));
    }

    #[tokio::test]
    async fn only_files_up_to_the_limit() {
        let d = Dir::new("limit");
        let big = d.ws().join("big");
        fs::write(&big, vec![b'a'; MAX_FILE_BYTES as usize]).unwrap();
        assert_eq!(
            read_limited(&big).await.ok().map(|b| b.len() as u64),
            Some(MAX_FILE_BYTES)
        );
        fs::write(&big, vec![b'a'; MAX_FILE_BYTES as usize + 1]).unwrap();
        let err = read_limited(&big).await.err().unwrap();
        assert_eq!(err.0, StatusCode::PAYLOAD_TOO_LARGE);
        let err = read_limited(&d.ws()).await.err().unwrap();
        assert_eq!(err.0, StatusCode::BAD_REQUEST);
    }
}
