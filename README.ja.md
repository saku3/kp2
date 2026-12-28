# kp2 — Markdown 手順書 + ブラウザターミナル

[English](README.md) | 日本語

ブラウザの左ペインに Markdown 手順書、右ペインに xterm.js のターミナルを表示し、
手順書の `bash` / `sh` / `shell` コードブロックの **Run** ボタンでコマンドをローカル shell に流し込むツールです。
「ローカルで動く Instruqt / Killercoda」の最小構成 (MVP) です。

```
Browser
  Markdown ──Run──▶ xterm.js ──WebSocket /ws──▶ kp2 (Rust) ──▶ PTY ──▶ $SHELL
                                                 │
                                                 └─ code-server (任意) ──▶ ブラウザ版 VS Code
```

backend は Rust 製の単一バイナリ `kp2` (`server/`) です。ターミナルの PTY を持ち、手順書とお気に入りの API を提供し、code-server が入っていれば起動し、ビルド済みの UI を同梱します。

## 必要なもの

ソースからビルドする場合に必要です (ビルド済みバイナリを使うなら不要)。

- Node.js 20 以上 (フロントエンドのビルドと開発用)
- Rust (stable)
- 任意: [code-server](https://github.com/coder/code-server) (macOS: `brew install code-server`)。入っているとブラウザ版 VS Code のペインが出ます

## 起動

### ビルド済みバイナリ

[リリース](https://github.com/saku3/kp2/releases)ごとに、macOS (Apple silicon、Intel) と Linux (x86_64、arm64。静的リンクなのでディストリビューションを問いません) 向けの `kp2` バイナリを 1 つずつ置いています。
自分のプラットフォームのアーカイブを取得して展開し、`kp2` を `PATH` の通った場所に置いてください。

```bash
tar xzf kp2-v0.1.0-aarch64-apple-darwin.tar.gz
```

```bash
./kp2 --version
```

### 開発

```bash
npm install
npm run dev
```

`npm run dev` は次の 2 つを同時に起動します。

| プロセス | バインド先 | 役割 |
| --- | --- | --- |
| kp2 (`cargo run`) | `127.0.0.1:7681` | PTY と shell、手順書とお気に入りの API、code-server の起動 |
| Vite dev server | `127.0.0.1:5173` | React UI の配信。`/ws` `/auth` `/api` を kp2 へプロキシ |

kp2 がログに出す `sign in:` のリンク (`http://127.0.0.1:5173/auth?code=…`) をブラウザで開いてください。[サインイン](#サインイン) を参照。

### テスト

```bash
npm test
```

```bash
cargo test --manifest-path server/Cargo.toml
```

`npm test` は [Vitest](https://vitest.dev/) でフロントエンドのテスト (`src/*.test.ts`) を実行します。Node.js 22.12 以上が必要です。対象は、diff や GitHub の permalink の解釈など、ブラウザなしで動く関数です。

### 単一バイナリで動かす

```bash
npm run build   # tsc + vite build + cargo build --release
npm start       # = server/target/release/kp2
```

`kp2` はビルド済みの UI を同梱しているので、Node も Vite も不要で <http://127.0.0.1:5173/> にそのまま出ます。最初はログの `sign in:` のリンクを開くか、`--open` を付けて起動します ([サインイン](#サインイン) を参照)。

```
kp2 [--port 5173] [--docs docs] [--workspace .] [--no-editor] [--editor-port 7682] [--open]
```

- `--docs`: 既定の手順書フォルダ (環境変数 `DOCS_DIR` でも指定可)
- `--workspace`: ターミナルの開始ディレクトリで、code-server が開くフォルダ (環境変数 `KP2_WORKSPACE` でも指定可)
- `--no-editor`: code-server が入っていても起動しない
- `--allowed-origin`: kp2 を使ってよいページのオリジンを追加する (例: `https://handson.example.com`)。ターミナルと、変更を伴うリクエストに効く。`--public-url` のオリジンは最初から許可されるので、2 つ目の URL で開くときだけ指定する。複数指定するときはフラグを繰り返すかカンマで区切る (環境変数 `KP2_ALLOWED_ORIGINS` でも指定可)
- `--editor-url`: エディタペインが code-server を読み込む URL。リバースプロキシが `/code/` を code-server へ転送する構成なら `/code/` を指定する。既定は `http://127.0.0.1:<editor-port>/` (環境変数 `KP2_EDITOR_URL` でも指定可)
- `--token`: 起動ごとのランダムなトークンの代わりに使う、固定のアクセストークン。`A-Z a-z 0-9 - . _ ~` で 16 文字以上。コマンドライン引数は `ps` で他のユーザーから見えるので、環境変数 `KP2_TOKEN` で渡すほうがよい
- `--no-auth`: アクセストークンなしで動かす。ポートに届く人は誰でもシェルを使える
- `--open`: kp2 が待ち受けを始めたら、1 回だけ使えるサインインリンクを既定のブラウザで開く (macOS は `open`、それ以外は `xdg-open`)。何もコピーしなくてもサインインできる
- `--public-url`: ブラウザが kp2 を開く URL (例: リバースプロキシの `https://handson.example.com`)。サインインリンクに使い、オリジンとして許可する。`https` ならクッキーに `Secure` を付ける。既定は `http://127.0.0.1:<port>` (環境変数 `KP2_PUBLIC_URL` でも指定可)

shell は `$SHELL` → `/bin/zsh` → `/bin/bash` の順で選び、ログインシェルとして起動します。

## サインイン

kp2 へのリクエスト (ページ、API、ターミナル) にはすべてサインインのクッキーが必要です。ターミナルはシェルそのもので、kp2 にはリバースプロキシ経由でも届きうるためです。
ブラウザがクッキーを受け取る方法は 2 つあります。

- **1 回だけ使えるリンク**: kp2 が起動時にログに出します。1 回使うと無効になり、使わなくても 10 分で切れます。ブラウザの履歴に残っても、使ったあとは無害です
  ```
  INFO sign in:   http://127.0.0.1:5173/auth?code=8d1e… (one-time link, 10 minutes)
  INFO token:     3f9c… (for the form at http://127.0.0.1:5173/auth)
  ```
- **サインインのフォーム**: `/auth` を開いて (サインインしていなければ kp2 がそこへ送ります) アクセストークンを入れます。トークンは `POST` で送られ、URL には出ません

そのあと kp2 がクッキー (`HttpOnly`、`SameSite=Lax`、30 日。HTTPS なら `Secure` も) を入れ、以降はトークンなしの URL (ブックマークも含む) で開けます。
自分のマシンで使うなら、`kp2 --open` で 1 回だけ使えるリンクを既定のブラウザで開くので、何もコピーしなくて済みます。

`--token` を指定しないと、アクセストークンは起動のたびに変わり、再起動するとどのブラウザもサインアウトされます。
リバースプロキシの後ろなどで動かし続ける kp2 では、トークンを固定しておくと再起動してもクッキーがそのまま使えます。

```bash
export KP2_TOKEN=$(openssl rand -hex 32)
```

```bash
kp2 --public-url https://handson.example.com
```

トークンを固定しているときは、kp2 はトークンをログに出しません (journald などのログは他の人が読めることがあるため)。1 回だけ使えるリンクも出しません。ブラウザごとに 1 回、`https://handson.example.com/auth` のフォームにトークンを入れてください。

## 手順書

デフォルトではリポジトリ内の `docs/*.md` を読み込みます。デフォルトは `docs/getting-started.md` です。
Markdown は実行時にサーバーが読み、変更は server-sent events で通知されるので、編集すると即座に左ペインだけが更新され、ターミナルはそのまま維持されます。

### 別のディレクトリの手順書を開く

リポジトリ外の任意のディレクトリを 3 通りの方法で指定できます。

1. **パスを入力**: ヘッダーのフォルダ名をクリックすると開くパネルに `~/notes/k8s` のようなパスを入れて **Open**。
   サブディレクトリの `.md` も再帰的に一覧に出ます。最近開いたフォルダは同じパネルに並び、次回起動時も最後に開いた場所を復元します。
2. **Choose folder…** (Chrome / Edge のみ): 同じパネルから OS のフォルダ選択ダイアログで選びます。この場合はブラウザが直接ファイルを読み、
   サーバーは関与しません。変更は 2 秒ごとのポーリングで検知します。リロード後は「Re-open」を押すと再度読めるようになります (ブラウザの権限仕様)。
3. **起動時の指定**: `kp2 --docs ~/notes` (または `DOCS_DIR=~/notes npm run dev`) でデフォルトのディレクトリを変えられます。`?dir=<path>` を URL に付けても同じです。

### お気に入り (Pinned)

よく使うフォルダや手順書はピン留めできます。ヘッダーの手順書名の横にある ☆ で今の手順書を、フォルダパネル内の ☆ でフォルダや最近の項目をピン留めし、パネルの **Pinned** から 1 クリックで開けます。

保存先はブラウザではなくファイルです (ブラウザを変えても残り、手で編集したり dotfiles に入れたりできます)。

| 優先順 | 場所 |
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

`dir` は `~` 始まりでも構いません。`label` は省略可能で、表示名になります。ファイルを手で編集すると開いているブラウザにも即時反映されます。
Choose folder… で選んだフォルダはパスをブラウザから取得できないためピン留めできません。パス入力で開き直してください。

`?doc=<ファイル名>` で表示する手順書を選べます (ヘッダーのファイル名をクリックしても切り替えられます)。

### 階層のあるフォルダ

サブディレクトリの `.md` も再帰的に読み込み、`k8s/setup.md` のような相対パスが手順書名になります。
ヘッダーのドロップダウンではサブディレクトリごとにまとめて表示されます。

Markdown 内の相対リンク (`[次へ](./ops/backup.md)` や `[戻る](../intro.md)`) は、同じフォルダ内の手順書を指していればクリックでその手順書に切り替わります。
フォルダの外に出るリンクや存在しないファイルへのリンクは取り消し線付きになり、クリックしても何も起きません。`http(s)://` のリンクは新しいタブで開きます。

GitHub のファイルの行を指す permalink を、単独の段落にそのまま貼ると、GitHub と同じようにその行のコードが展開されます。

```markdown
https://github.com/saku3/kp2/blob/<完全なコミットハッシュ>/src/main.tsx#L1-L10
```

ファイルはブラウザが `raw.githubusercontent.com` から取得するので、対象は public リポジトリだけです。取得できないとき (private リポジトリ、オフライン、10 秒以内に応答がないなど)、ファイルが 5 MiB を超えるとき、範囲に含まれるファイルの行が 500 行を超えるときは、通常のリンクのまま表示します。
`[表示名](url)` と書いたリンク、文中や詰めて書いたリスト内のリンク、ブランチへのリンク、`#L…` のないリンクは展開しません。展開したコードに付くのは **Copy** だけで、**Run** と **Insert** は付きません。

#### ワークスペースのコードを埋め込む

行を指定した `vscode:` リンクを、単独の段落に `<…>` で囲んで書くと、手元のファイルのその行が展開されます。

```markdown
<vscode:src/main.tsx#L1-L10>
```

- パスはワークスペース (`--workspace`) からの相対パスです。ワークスペースの中のファイルなら絶対パスでも書けます。シンボリックリンク経由も含めて、ワークスペースの外に出るパスは拒否します。空白は `%20`、`?` は `%3F`、`#` は `%23` と書きます
- `#L10` で 1 行、`#L10-L30` で範囲を埋め込みます。範囲がファイルの終わりを超えてもかまいませんが、含まれる行は 500 行までです
- ファイル名をクリックすると、エディタで開始行が開きます。code-server がなくてもコードは表示されます
- 手順書を開いたときと保存したとき、**Reload** ボタンを押したときに読み直します。コードのほうを保存しても表示は更新されません
- 読めないとき (ファイルがない、バイナリ、該当行が UTF-8 でない、5 MiB を超える、その行がない、500 行を超えるなど) は、リンクと一緒に理由を表示します
- `[表示名](vscode:…)` と書いたリンク、文中や詰めて書いたリスト内のリンク、行の指定がないリンクは展開しません
- パスの `?` 以降は、将来の指定用に予約しています。今は `?` の付いたリンクを展開しません

GitHub の permalink との使い分け:

| | GitHub の permalink | `<vscode:…>` |
| --- | --- | --- |
| 表示するもの | そのコミットの時点のファイル。変わらない | いま手元にあるファイル。コミットしていない変更も含む |
| 向いている用途 | 特定のバージョンの解説、他の人と共有する手順書 | いま変更したり動かしたりしているコード |
| 使える条件 | public リポジトリで、オンライン | ワークスペースの中のファイル。オフラインでもよい |
| 注意点 | あとからの変更は反映されない | コードが動いても行番号は変わらないので、編集すると違う行が表示されることがある |

コードブロックは、先頭の ` ``` ` の後に書いた言語 (`rust`、`go`、`c`、`bash`、`json`、`yaml`、`toml`、`dockerfile` など) でシンタックスハイライトされます。GitHub やワークスペースから展開した行は、ファイル名から言語を判定します。言語を書いていないブロックと、対応していない言語のブロックは単色で表示されます。

GitHub と同じ書き方のアラート (`> [!NOTE]`、`> [!TIP]`、`> [!IMPORTANT]`、`> [!WARNING]`、`> [!CAUTION]`) は色付きの囲みで表示されます。

画像 (`![構成図](./img/arch.png)`) の相対パスも手順書の場所から解決され、同じフォルダ内の画像 (png / jpg / gif / svg / webp / avif) が表示されます。

` ```mermaid ` のコードブロックは [Mermaid](https://mermaid.js.org/) の図として描画されます。構文エラーのときはソースとエラーメッセージを表示します。

` ```diff ` のコードブロックは GitHub と同じように行ごとに色が付きます (`+` は緑、`-` は赤、`@@` は青)。

```diff
 "process": {
-  "terminal": true,
+  "terminal": false,
```

指定ディレクトリからサーバーが返すのは `.md` ファイルと上記の画像だけで、`..` などで外に出ることはできません。埋め込むコードはワークスペースの中からだけ読みます。

すべてのコードブロックに **Copy** があり、内容をクリップボードにコピーします。
言語が `bash` / `sh` / `shell` のときはさらに次の 2 つが表示されます。

- **Run**: 表示されている内容をそのままターミナルへ送り、最後に Enter を送ります。複数行はそのまま順に実行されます。コード部分の**ダブルクリック**でも同じです。
- **Insert**: 内容を入力するだけで Enter は送りません (bracketed paste で送るので、複数行でも 1 つの入力として編集できます)。

## エディタ (code-server)

code-server が入っていると kp2 が子プロセスとして起動し、ヘッダー右端に **Editor** ボタンが出ます。押すと右ペインが上下に分かれて上にブラウザ版 VS Code、下にターミナルが出ます (境界はドラッグで動かせます)。もう一度押すと隠れます。既定は隠れた状態で、選択はブラウザに記憶されます。手順書の `vscode:` リンクを押すと自動で表示されます。ヘッダーの手順書名の横にある鉛筆アイコンで、いま表示している手順書そのものを VS Code で開けます。保存すると左ペインが即時更新されます。
VS Code が開くフォルダ (ワークスペース) は既定で kp2 を起動したディレクトリ (`npm run dev` ならリポジトリのルート) で、`kp2 --workspace ~/src/myproject` または `KP2_WORKSPACE=~/src/myproject npm run dev` で変えられます。
ターミナルとエディタは同じローカルファイルシステムを見ているので、「手順書を読む → エディタで編集 → Run で実行 → ターミナルで結果を見る」がブラウザの中で完結します。

手順書からファイルを開くには `vscode:` リンクを書きます。パスはワークスペースからの相対パスで、`#L行番号` で行を指定できます (`#L開始行-L終了行` なら開始行が開きます)。

```markdown
[main.rs を開く](vscode:src/main.rs#L120)
```

クリックすると kp2 の `/api/open` が `code-server -r` を実行し、動いている VS Code の該当ファイルが開きます (ページのリロードはありません)。
code-server が動いていないときは説明が表示されるだけです。
コードを手順書の中に表示したいときは、[ワークスペースのコードを埋め込む](#ワークスペースのコードを埋め込む) を参照してください。

エディタペインの iframe は code-server 自身のオリジン (`http://127.0.0.1:7682/`) を指すので、ブラウザから見えるオリジンは kp2 と code-server の 2 つになります。

code-server のユーザーデータは `~/.local/share/kp2/code-server` (または `$XDG_DATA_HOME/kp2/code-server`) に置きます。
`code-server -r` が既存インスタンスを見つけるための IPC ソケットがここに作られるため、短いパスである必要があります。

## レイアウト

左の手順書と右のターミナルの境界はドラッグで動かせます。幅はブラウザに記憶されます。エディタを表示しているときは、エディタとターミナルの境界も同様にドラッグできます。

## ターミナル操作

- 通常のキー入力、Ctrl-C などの制御キーはそのまま shell に届きます
- コピー: 選択して Cmd+C (macOS) / Ctrl+Shift+C。ペースト: Cmd+V / Ctrl+Shift+V
- ウィンドウ/ペインのサイズ変更に追従して PTY を resize します
- 接続が切れた場合はターミナル上部の **Reconnect** で再接続できます

## セキュリティ

このツールはローカルマシン上で任意のコマンドを実行できます。

- kp2 も code-server も Vite も **127.0.0.1 のみ** にバインドします。code-server は `--auth none` で起動しており、localhost 以外に公開すると誰でも操作できてしまいます
- kp2 へのリクエストには、`--no-auth` で起動していない限りアクセストークンのクッキーが必要です ([サインイン](#サインイン) を参照)
- ターミナルの WebSocket と、変更を伴うリクエスト (`POST` / `PUT`) は、kp2 自身のオリジンからしか受け付けません。スキーム・ホスト・ポートまで完全一致で比べます (`http://127.0.0.1:<port>`、`http://localhost:<port>`、`--public-url`、`--allowed-origin`)。ほかのサイトのページも、同じマシンの別のポートのページも、クッキーを使って kp2 を操作できません
- クッキーはポートで分かれません ([RFC 6265 の 8.5 節](https://www.rfc-editor.org/rfc/rfc6265#section-8.5))。ブラウザが同じホスト名の別のサービス (`127.0.0.1` やプロキシのホストの別のポート) に送られると、そのサービスにもクッキーが届きます。ほかのサービスを信頼できるホストでだけ kp2 を動かしてください
- Run ボタンが送る内容は、画面に表示されているコードブロックの内容そのものです。隠しコマンドや変換はありません
- Markdown を開いただけでは何も実行されません。実行は必ずボタン操作かキー入力によります
- GitHub の permalink を含む手順書を開くと、ブラウザがそのファイルを `raw.githubusercontent.com` から取得します (Cookie とリファラは送りません)
- サインインしたブラウザは、ワークスペースの中のファイルを kp2 経由で読めます (`/api/code`、5 MiB まで)。ターミナルから読めるのと同じです。ワークスペースの外のファイルは拒否します

## 構成

```
docs/getting-started.md   手順書 (Markdown、デフォルトのディレクトリ)
server/                   Rust backend (単一バイナリ kp2)
  src/main.rs             CLI、ルーティング、同梱 UI の配信
  src/auth.rs             サインイン (1 回だけのリンク、トークンのフォーム)、クッキー、全ルートの前段のオリジンとクッキーの確認
  src/pty.rs              WebSocket 接続ごとの PTY、ターミナルのワイヤプロトコル
  src/code.rs             埋め込むコード用に、ワークスペースの中のファイルを読む
  src/docs.rs             任意ディレクトリの .md 一覧と本文、フォルダ監視
  src/favorites.rs        favorites.json の読み書き
  src/editor.rs           code-server の起動、稼働確認、ファイルを開く API
  src/events.rs           server-sent events (/api/events)
vite.config.ts            dev server の localhost bind と kp2 へのプロキシ
src/terminal.ts           ターミナルプロトコルの WebSocket クライアント (入力、出力、resize、フロー制御)
src/TerminalPane.tsx      xterm.js + fit addon + resize/copy/paste
src/Guide.tsx             Markdown レンダリングと Copy / Insert / Run、リンク処理
src/github.ts             GitHub の permalink の解釈と該当行の取得
src/GithubSnippet.tsx     GitHub の permalink が指すコードの表示
src/local-code.ts         ワークスペースのファイルの該当行の取得
src/LocalSnippet.tsx      <vscode:…> が指すコードの表示
src/lines.ts              ファイルからの行の切り出し
src/QuotedCode.tsx        引用した行の描画 (GitHub とワークスペースで共通)
src/highlight.ts          コードを色付きのトークンに分ける処理 (lowlight / highlight.js)
src/Tokens.tsx            そのトークンの描画
src/docs.ts               手順書ストア (サーバー経由 / File System Access API の 2 系統)、手順書の選択、お気に入り
src/DocsPicker.tsx        ヘッダーのフォルダ / 手順書セレクタとフォルダ選択パネル
src/editor.ts             エディタの稼働状態、表示のオン / オフ、vscode: リンクの解釈
src/EditorToggle.tsx      ヘッダーの Editor ボタン
src/SplitPane.tsx         エディタ / ターミナルの上下分割 (ドラッグで比率変更)
src/App.tsx               2 ペインレイアウト
```
