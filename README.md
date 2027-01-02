# kp2 — Markdown runbooks + a browser terminal

English | [日本語](README.ja.md)

kp2 shows a Markdown runbook in the left pane and an xterm.js terminal in the right pane of your browser.
Every `bash` / `sh` / `shell` code block in the runbook gets a **Run** button that sends the command to your local shell.
Think of it as a minimal, local-only Instruqt / Killercoda (MVP).

```
Browser
  Markdown ──Run──▶ xterm.js ──WebSocket /ws──▶ kp2 (Rust) ──▶ PTY ──▶ $SHELL
                                                 │
                                                 └─ code-server (optional) ──▶ browser-based VS Code
```

The backend is a single Rust binary, `kp2` (`server/`). It owns the PTY behind the terminal, serves the runbook and favorites APIs, starts code-server when it is installed, and embeds the built UI.

## Requirements

To build from source (not needed for the prebuilt binaries):

- Node.js 20 or later (to build and develop the frontend)
- Rust (stable)
- Optional: [code-server](https://github.com/coder/code-server) (macOS: `brew install code-server`). When installed, a browser-based VS Code pane becomes available

## Getting started

### Prebuilt binaries

Each [release](https://github.com/saku3/kp2/releases) ships a single `kp2` binary for macOS (Apple silicon, Intel) and Linux (x86_64, arm64; statically linked, runs on any distribution).
Download the archive for your platform, extract it and put `kp2` on your `PATH`.

```bash
tar xzf kp2-v0.1.0-aarch64-apple-darwin.tar.gz
```

```bash
./kp2 --version
```

### Development

```bash
npm install
npm run dev
```

`npm run dev` starts the following two processes together.

| Process | Bind address | Role |
| --- | --- | --- |
| kp2 (`cargo run`) | `127.0.0.1:7681` | PTY and shell, the runbook and favorites APIs, starting code-server |
| Vite dev server | `127.0.0.1:5173` | Serves the React UI. Proxies `/ws`, `/auth` and `/api` to kp2 |

Open the `sign in:` link that kp2 prints in the log (`http://127.0.0.1:5173/auth?code=…`) in your browser. See [Sign-in](#sign-in).

### Tests

```bash
npm test
```

```bash
cargo test --manifest-path server/Cargo.toml
```

```bash
npm run test:e2e
```

`npm test` runs the frontend tests (`src/*.test.ts`) with [Vitest](https://vitest.dev/), which needs Node.js 22.12 or later. They cover the functions that work without a browser, such as reading a diff or a GitHub permalink.

`npm run test:e2e` builds kp2 and runs the tests in `e2e/` with [Playwright](https://playwright.dev/): a real browser, the real server and real shells, for what only shows when they work together, such as a command that runs twice. Each test has a kp2 and folders of its own, and checks what the shells ran. It needs Rust, and a browser to be installed once:

```bash
npx playwright install --only-shell chromium
```

### Running the single binary

```bash
npm run build   # tsc + vite build + cargo build --release
npm start       # = server/target/release/kp2
```

`kp2` embeds the built UI, so it serves <http://127.0.0.1:5173/> without Node or Vite. Open the `sign in:` link from its log the first time, or start it with `--open` (see [Sign-in](#sign-in)).

```
kp2 [--port 5173] [--docs docs] [--workspace .] [--no-editor] [--editor-port 7682] [--open]
```

- `--docs`: the default runbook folder (env: `DOCS_DIR`)
- `--workspace`: the folder the terminal starts in and code-server opens (env: `KP2_WORKSPACE`)
- `--no-editor`: do not start code-server even when it is installed
- `--allowed-origin`: an extra origin such as `https://handson.example.com` whose pages may use kp2 (the terminal and requests that change something). The origin of `--public-url` is already allowed, so this is only for a second URL. Repeat it or separate with commas (env: `KP2_ALLOWED_ORIGINS`)
- `--editor-url`: the URL the editor pane loads code-server from, such as `/code/` when a reverse proxy forwards that path to code-server. Defaults to `http://127.0.0.1:<editor-port>/` (env: `KP2_EDITOR_URL`)
- `--token`: a fixed access token instead of a new random one per start, at least 16 characters of `A-Z a-z 0-9 - . _ ~`. Prefer the env var `KP2_TOKEN`: a command-line argument is visible to other users in `ps`
- `--no-auth`: serve without the access token. Anyone who can reach the port gets a shell
- `--open`: once kp2 is listening, open a one-time sign-in link in the default browser (`open` on macOS, `xdg-open` elsewhere), so you are signed in without copying anything
- `--public-url`: the URL the browser opens kp2 at, such as `https://handson.example.com` behind a reverse proxy. Used for the sign-in link, allowed as an origin, and when it is `https`, the cookie is marked `Secure`. Defaults to `http://127.0.0.1:<port>` (env: `KP2_PUBLIC_URL`)

The shell is chosen in the order `$SHELL`, `/bin/zsh`, `/bin/bash` and started as a login shell.

## Sign-in

Every request to kp2 (the page, the APIs and the terminal) needs a sign-in cookie, because the terminal is a shell and kp2 can be reached through a reverse proxy.
The browser gets the cookie in one of two ways:

- **One-time link**: kp2 prints it when it starts. It works once and expires after 10 minutes, so it is harmless once used, even though it stays in the browser history
  ```
  INFO sign in:   http://127.0.0.1:5173/auth?code=8d1e… (one-time link, 10 minutes)
  INFO token:     3f9c… (for the form at http://127.0.0.1:5173/auth)
  ```
- **Sign-in form**: open `/auth` (kp2 sends you there when you are not signed in) and enter the access token. The token is sent by `POST` and never appears in a URL

Then kp2 sets a cookie (`HttpOnly`, `SameSite=Lax`, 30 days, and `Secure` when served over HTTPS) and the browser opens kp2 at the plain URL, bookmarks included.
On your own machine, `kp2 --open` opens a one-time link in the default browser, so there is nothing to copy.

Without `--token`, the access token is new at every start, and a restart signs every browser out.
For a kp2 that keeps running, such as one behind a reverse proxy, fix the token so the cookie survives restarts:

```bash
export KP2_TOKEN=$(openssl rand -hex 32)
```

```bash
kp2 --public-url https://handson.example.com
```

With a fixed token, kp2 never prints it (logs such as journald may be readable by others) and prints no one-time link either: enter the token in the form at `https://handson.example.com/auth`, once on each browser.

## Runbooks

By default, kp2 loads `docs/*.md` from the repository, starting with `docs/getting-started.md`.
The server reads the Markdown at request time and pushes changes over server-sent events, so editing a file updates only the left pane immediately while the terminal keeps running.

### Opening runbooks from another directory

You can point kp2 at any directory outside the repository in three ways.

1. **Type a path**: click the folder name in the header, enter a path such as `~/notes/k8s` in the panel, and press **Open**.
   `.md` files in subdirectories are listed recursively. Recently opened folders appear in the same panel, and the last location is restored on the next start.
2. **Choose folder…** (Chrome / Edge only): pick a folder with the OS folder dialog from the same panel. In this mode the browser reads the files directly and
   the server is not involved. Changes are detected by polling every 2 seconds. After a reload, press **Re-open** to regain access (a browser permission rule).
3. **At startup**: `kp2 --docs ~/notes` (or `DOCS_DIR=~/notes npm run dev`) changes the default directory. Appending `?dir=<path>` to the URL does the same.

### Favorites (Pinned)

Frequently used folders and runbooks can be pinned. The ☆ next to the runbook name in the header pins the current runbook, and the ☆ inside the folder panel pins a folder or a recent entry. Pinned items open with one click from the **Pinned** section of the panel.

Favorites are stored in a file rather than in the browser, so they survive browser changes and can be edited by hand or kept in your dotfiles.

| Priority | Location |
| --- | --- |
| 1 | `$KP2_CONFIG_DIR/favorites.json` |
| 2 | `$XDG_CONFIG_HOME/kp2/favorites.json` |
| 3 | `~/.config/kp2/favorites.json` |

```json
{
  "favorites": [
    { "dir": "~/notes/k8s" },
    { "dir": "~/notes/k8s", "doc": "setup.md", "label": "K8s setup" }
  ]
}
```

`dir` may start with `~`. `label` is optional and used as the display name. Editing the file by hand is reflected immediately in open browsers.
Folders picked with **Choose folder…** cannot be pinned because the browser does not expose their path. Open them by typing the path instead.

`?doc=<file name>` selects the runbook to show (clicking the file name in the header does the same).

### Nested folders

`.md` files in subdirectories are loaded recursively, and a relative path such as `k8s/setup.md` becomes the runbook name.
The header dropdown groups them by subdirectory.

Relative links inside Markdown (`[Next](./ops/backup.md)`, `[Back](../intro.md)`) switch to that runbook when the target is inside the same folder.
Links that leave the folder or point to a missing file are shown with a strikethrough and do nothing when clicked. `http(s)://` links open in a new tab.

A GitHub permalink to lines of a file, pasted as is in a paragraph of its own, is replaced by those lines, as on GitHub:

```markdown
https://github.com/saku3/kp2/blob/<full commit hash>/src/main.tsx#L1-L10
```

The browser fetches the file from `raw.githubusercontent.com`, so this works for public repositories only. When the lines cannot be fetched (a private repository, offline, no answer within 10 seconds), the file is larger than 5 MiB, or the range has more than 500 lines of the file, the plain link is shown.
Links written as `[text](url)`, links within a sentence or a tight list, links to a branch, and links without `#L…` stay links. The quoted code has only a **Copy** button, no **Run** or **Insert**.

#### Embedding code from the workspace

A `vscode:` link with lines, written as `<…>` in a paragraph of its own, is replaced by those lines of the file on disk:

```markdown
<vscode:src/main.tsx#L1-L10>
```

- The path is relative to the workspace (`--workspace`), or absolute as long as the file is inside it. A path that leaves the workspace, also through a symlink, is refused. Write a space as `%20`, `?` as `%3F` and `#` as `%23`
- `#L10` embeds one line, and `#L10-L30` a range. A range may go past the end of the file, but can hold at most 500 lines of it
- Clicking the file name opens the editor at the first line. The code is shown even without code-server
- The file is read again when the runbook is opened or saved, or with the **Reload** button. Saving the code itself does not update the page
- When the lines cannot be read (a missing or binary file, lines that are not UTF-8, a file larger than 5 MiB, no such line, more than 500 lines), the link is shown with the reason
- Links written as `[text](vscode:…)`, links within a sentence or a tight list, and links without lines stay links
- `?hash=…` after the path notices later changes (see below). Anything else after a `?` is reserved for future options, and such a link is not embedded for now

To be told when the code no longer is what the runbook describes, press **Copy link** on the embedded code and paste the link over the one in the runbook. It now has a hash of the lines:

```markdown
<vscode:src/main.tsx?hash=f6406e11478e#L1-L10>
```

| The lines are | What is shown |
| --- | --- |
| the same | the code, as without a hash |
| not there, but the same lines are at one other place in the file | the code at that place, and a link to where it was |
| changed (or found in several other places) | the lines now at that place, with a warning |

- After a move or a change, **Copy link** again gives the link for the lines shown
- A hash cannot tell code that moved from a copy that was there all along: if the runbook describes one of two identical pieces of code and that one is edited, the other is shown. Check the place before updating the link. Embedding a few more lines around the code (the function's first line, say) avoids this
- Only the embedded lines are compared, whitespace included, when the file is read. The hash cannot tell what they were before
- The hash is the first 12 digits of the SHA-256 of the lines, each ended by LF: `sed -n 1,10p src/main.tsx | shasum -a 256`
- The same lines are searched for up to about 10,000 lines away
- Browsers compute it only on `https` or localhost. Elsewhere the code is shown with a note that it could not be compared

Which one to use:

| | GitHub permalink | `<vscode:…>` |
| --- | --- | --- |
| Shows | the file at that commit; it never changes | the file on disk now, including uncommitted changes |
| Good for | explaining a certain version, runbooks shared with others | code you are changing or running right now |
| Works for | public repositories, online | any file in the workspace, offline too |
| Watch out for | does not follow later changes | the line numbers stay the same when the code moves, so other lines may be shown after an edit, unless the link has a hash |

Code blocks are syntax-highlighted by the language written after the opening ` ``` ` (`rust`, `go`, `c`, `bash`, `json`, `yaml`, `toml`, `dockerfile`, …), and lines quoted from GitHub or the workspace by the file's name. A block without a language, or with an unknown one, is shown in one colour.

GitHub-style alerts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`) are rendered as coloured callouts.

Relative image paths (`![Diagram](./img/arch.png)`) are resolved from the runbook too, and images inside the same folder (png / jpg / gif / svg / webp / avif) are shown.

` ```mermaid ` code blocks are drawn as [Mermaid](https://mermaid.js.org/) diagrams. On a syntax error the source is shown along with the error message.

` ```diff ` code blocks are coloured by line, as on GitHub: `+` green, `-` red, `@@` blue.

```diff
 "process": {
-  "terminal": true,
+  "terminal": false,
```

From the chosen directory, the server only serves `.md` files and the images above; `..` and similar tricks cannot escape it. Embedded code is read from the workspace only.

Every code block has a **Copy** button that copies its content to the clipboard.
Blocks whose language is `bash` / `sh` / `shell` additionally get these two buttons.

- **Run**: sends the content exactly as shown to the terminal, followed by Enter. Multi-line blocks run line by line in order. **Double-clicking** the code does the same.
- **Insert**: types the content without sending Enter (sent via bracketed paste, so a multi-line block can be edited as a single input).

## Editor (code-server)

When code-server is installed, kp2 starts it as a child process and an **Editor** button appears at the right end of the header. Pressing it splits the right pane vertically, with browser-based VS Code on top and the terminal below (drag the divider to resize). Press it again to hide the editor. It is hidden by default, and your choice is remembered by the browser. Clicking a `vscode:` link in a runbook shows the editor automatically. The pencil icon next to the runbook name in the header opens the runbook itself in VS Code; saving updates the left pane immediately.
The folder VS Code opens (the workspace) defaults to the directory kp2 was started in (the repository root under `npm run dev`) and can be changed with `kp2 --workspace ~/src/myproject` or `KP2_WORKSPACE=~/src/myproject npm run dev`.
The terminal and the editor see the same local filesystem, so "read the runbook → edit in the editor → Run → check the result in the terminal" all happens inside the browser.

To open a file from a runbook, write a `vscode:` link. The path is relative to the workspace, and `#L<line>` jumps to a line (`#L<first>-L<last>` to the first one).

```markdown
[Open main.rs](vscode:src/main.rs#L120)
```

Clicking it makes kp2's `/api/open` run `code-server -r`, which opens the file in the running VS Code instance (no page reload).
When code-server is not running, an explanation is shown instead.
To show the code in the runbook itself, see [Embedding code from the workspace](#embedding-code-from-the-workspace).

The editor pane is an iframe that points at code-server's own origin (`http://127.0.0.1:7682/`), so the browser sees two origins: kp2 and code-server.

code-server's user data lives in `~/.local/share/kp2/code-server` (or `$XDG_DATA_HOME/kp2/code-server`).
The IPC socket that `code-server -r` uses to find the running instance is created there, so the path has to be short.

## Layout

Drag the divider between the runbook on the left and the terminal on the right to resize them. The width is remembered by the browser. When the editor is shown, the divider between the editor and the terminal can be dragged the same way.

## Terminal

- Ordinary key input and control keys such as Ctrl-C go straight to the shell
- Copy: select and press Cmd+C (macOS) / Ctrl+Shift+C. Paste: Cmd+V / Ctrl+Shift+V
- The PTY is resized to follow window and pane resizes
- If the connection drops, press **Reconnect** at the top of the terminal

### More than one terminal

To watch something in one terminal while running commands in another, name a terminal after the language of a code block:

````markdown
```bash {term=observe}
watch -n1 'lsns -t pid'
```
````

- **Run** and **Insert** send this block to the terminal `observe`, shown as `→ observe` on the block. It opens below the others the first time; opening the runbook opens nothing. Blocks without a `term` go to the main terminal (`main`), as before
- Every terminal is a shell of its own, started in the workspace: the directory and variables of one are not seen in another
- Terminals stay open when you go to another runbook, and the same name there means the same shell. Reloading the page ends them all
- **×** closes a terminal and ends its shell, along with what runs in it. The main one cannot be closed. Drag the dividers to change the heights
- At most 4 can be open, the main one included. A block for a fifth cannot be run until one is closed
- A name has up to 24 letters, digits, `-` and `_`. A `term` that cannot be read disables **Run** and **Insert** and shows why, instead of sending the command to another terminal
- While a terminal opens (usually under a second), no other block can be run, so commands run in the order you pressed them. The block shows **Opening…**, and step mode goes on once the command is sent
- kp2 0.3.0 and earlier ignore `term` and send every block to the one terminal, where a command such as `watch` would take the next ones as its input

## Security

This tool can run arbitrary commands on your local machine.

- kp2, code-server and Vite all bind to **127.0.0.1 only**. code-server runs with `--auth none`, so anyone who can reach it beyond localhost can control it
- Every request to kp2 needs the access token cookie (see [Sign-in](#sign-in)), unless kp2 is started with `--no-auth`
- The terminal WebSocket, and every request that changes something (`POST` / `PUT`), accept only kp2's own origins, matched exactly (scheme, host and port): `http://127.0.0.1:<port>`, `http://localhost:<port>`, `--public-url` and `--allowed-origin`. A page on another site, or on another port of the same machine, cannot use the cookie to drive kp2
- Cookies are not isolated by port ([RFC 6265, 8.5](https://www.rfc-editor.org/rfc/rfc6265#section-8.5)): if the browser is sent to another service on the same host name (another port of `127.0.0.1`, or of the proxy's host), that service receives the cookie. Run kp2 only on a host whose other services you trust
- What the Run button sends is exactly the content of the code block shown on screen. There are no hidden commands or transformations
- Merely opening a Markdown file executes nothing. Execution always requires a button click or a keystroke
- Opening a runbook that contains GitHub permalinks makes the browser fetch those files from `raw.githubusercontent.com`, without cookies or a referrer
- A signed-in browser can read any file in the workspace through kp2 (`/api/code`, up to 5 MiB), as it can from the terminal. Files outside the workspace are refused

## Project layout

```
docs/getting-started.md   Runbook (Markdown, the default directory)
server/                   Rust backend (the single kp2 binary)
  src/main.rs             CLI, routing, serving the embedded UI
  src/auth.rs             Sign-in (one-time links, the token form), the cookie, the origin and cookie check in front of every route
  src/pty.rs              PTY per WebSocket connection, the terminal wire protocol
  src/code.rs             Reading files in the workspace, for embedded code
  src/docs.rs             Listing and reading .md files in any directory, folder watching
  src/favorites.rs        Reading and writing favorites.json
  src/editor.rs           Starting code-server, health check, the open-file API
  src/events.rs           Server-sent events (/api/events)
vite.config.ts            Localhost bind for the dev server and the proxy to kp2
src/terminal.ts           WebSocket client for the terminal protocol (input, output, resize, flow control)
src/TerminalPane.tsx      One terminal: xterm.js + fit addon + resize/copy/paste
src/TerminalStack.tsx     All terminals, one above the other, and sending text to one by name
src/sender.ts             Sending a command once its terminal is ready, in order
src/shares.ts             The heights of the terminals
src/terminals.ts          Which terminals are open
src/term-target.ts        Reading {term=name} from a code block
src/settle.ts             Waiting until a new shell can be typed into
src/Guide.tsx             Markdown rendering, the Copy / Insert / Run buttons and link handling
src/github.ts             Parsing GitHub permalinks and fetching the lines they point at
src/GithubSnippet.tsx     The quoted lines of a GitHub permalink
src/local-code.ts         Fetching lines of a file in the workspace
src/LocalSnippet.tsx      The embedded lines of a <vscode:…> link
src/lines.ts              Picking lines out of a file
src/code-hash.ts          The hash of embedded lines, and finding them after they moved
src/QuotedCode.tsx        Drawing quoted lines (GitHub and workspace)
src/highlight.ts          Splitting code into coloured tokens (lowlight / highlight.js)
src/Tokens.tsx            Drawing those tokens
src/docs.ts               Runbook store (server-backed and File System Access API), runbook selection, favorites
src/DocsPicker.tsx        Folder / runbook selector in the header and the folder panel
src/editor.ts             Editor availability, show/hide state, vscode: link handling
src/EditorToggle.tsx      The Editor button in the header
src/SplitPane.tsx         Vertical editor / terminal split (drag to change the ratio)
src/drag.ts               Following the drag of a divider
src/App.tsx               Two-pane layout
e2e/                      Tests in a browser, with a kp2 of their own (kp2.ts)
```
