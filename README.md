# 2nd Brain

One long-term memory shared by **you** (Mac, iPhone, iPad and Windows apps) and **every Claude** you use (Claude Code, Claude.ai, Claude Desktop). Claude saves what it learns while it works, in every project, and recalls it next time. You can browse, search, edit, pin and attach images or files to any memory.

> **Installing with an AI agent?** Point it at [`AI_INSTALL.md`](AI_INSTALL.md). It checks your computer, picks the right build and walks through every step.

```
 ┌──── Apps ─────────────────────────────┐        ┌──────── Claude ─────────┐
 │ Mac · iPhone · iPad (SwiftUI)         │        │ Claude Code (plugin)     │
 │ Windows (Electron)                    │        │ Claude.ai / Desktop      │
 │ browse · search · edit · attachments  │        │   (custom connector)     │
 │ Settings → Claude connections         │        │                          │
 └───────────────┬───────────────────────┘        └───────────┬─────────────┘
                 │ email/password session                     │ MCP (Streamable HTTP)
                 ▼                                            ▼  /mcp/<token>
        ┌──────────────────────── Appwrite Cloud (your own project) ─────────────────┐
        │ Auth (users) · TablesDB "brain": memories, tokens (row-level permissions)  │
        │ Storage bucket "attachments" · Function "second-brain-mcp": MCP connector  │
        └────────────────────────────────────────────────────────────────────────────┘
```

| Folder | What |
|---|---|
| `server/` | MCP connector (TypeScript) and the scripts that provision and deploy your Appwrite backend |
| `apple/` | SwiftUI app for macOS 14+, iOS 17+ and iPadOS, generated with XcodeGen |
| `windows/` | Windows 10/11 app (Electron), x64 and ARM64. Installers are on the [Releases](../../releases) page |
| `claude-plugin/` | Claude Code plugin: MCP server config, a SessionStart hook that loads your memories, a skill, and `/remember` and `/recall` |

Everyone runs their **own** backend, which is free on Appwrite Cloud's starter plan. Your memories never touch anyone else's server.

## What Claude can do

The connector gives Claude 9 tools: `remember`, `search_memories`, `list_memories`, `get_memory`, `update_memory` (with `append`), `delete_memory`, `get_attachment`, `attach_file` and `brain_overview`. It also tells every Claude to check the brain at the start of a task, to save findings without being asked, and never to store secrets.

Claude can see attached images (up to 4.5 MB) and read attached text files (up to 400 KB). In the apps you can attach photos and any file up to 30 MB each. Deleting a memory deletes its files.

## Set up

You need: Node.js 20+, an [Appwrite Cloud](https://cloud.appwrite.io) account, and Git. To build the Apple apps you also need a Mac with Xcode 16+ and [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`).

### 1. Create your Appwrite project
1. Sign in at <https://cloud.appwrite.io> and create a project, for example "2nd Brain". Note its **Project ID** and **API endpoint** (Settings), for example `https://fra.cloud.appwrite.io/v1`.
2. Create an API key (Overview → Integrations → API keys) with these scopes: `databases.read/write`, `tables.read/write`, `columns.read/write`, `indexes.read/write`, `rows.read/write`, `buckets.read/write`, `files.read/write`, `functions.read/write`, `execution.write` and `rules.read`. The key is only used to deploy.
3. If you'll use the Apple apps, add the platforms (Overview → Add platform → Apple): **iOS** and **macOS**, with the bundle ID you'll build with (see step 3). The Windows app needs no platform.
4. Create `server/.env` (git ignores it):
   ```
   APPWRITE_ENDPOINT=https://<region>.cloud.appwrite.io/v1
   APPWRITE_PROJECT_ID=<project id>
   APPWRITE_API_KEY=<api key>
   ```

### 2. Deploy the backend
```bash
cd server
npm install
npm test
npm run build
npm run setup
```
`setup` is safe to run again. It creates the `brain` database, the `memories` and `tokens` tables with row security, the `attachments` bucket, and the `second-brain-mcp` function, and deploys the connector. It also writes `apple/AppwriteConfig.json` and `windows/config.json` for the apps.

Functions created through the API don't get a web address automatically. The first time, open the Appwrite console → Functions → *2nd Brain MCP connector* → Domains → **Add domain**. Enter a subdomain of your region's function domain (for example `brain-<something>.fra.appwrite.run`) and set the target to *Active deployment*. Add it to `server/.env` as `BRAIN_CONNECTOR_URL=https://…` and run `npm run setup` again. It should finish with a passing `/health` check.

### 3. Install the apps

**Windows 10/11:** download the installer for your PC from [Releases](../../releases/latest):
- `2nd-Brain-Setup-<version>-x64.exe` for Intel and AMD PCs
- `2nd-Brain-Setup-<version>-arm64.exe` for ARM PCs (Snapdragon / Copilot+)

The installer isn't code-signed, so Windows SmartScreen may warn you: choose *More info → Run anyway*. On first launch, enter your Appwrite endpoint, project ID and connector URL. To build it yourself instead, run `cd windows && npm ci && npm run dist`. The installers appear in `windows/release/`, and if `windows/config.json` exists the server settings are built in.

**Mac, iPhone, iPad:** in `apple/project.yml`, set `DEVELOPMENT_TEAM` to your Apple team ID and `PRODUCT_BUNDLE_IDENTIFIER` (and `bundleIdPrefix`) to a bundle ID you own, matching the Appwrite platforms. Then:
```bash
cd apple
xcodegen generate
open SecondBrain.xcodeproj
```
Run the **SecondBrain** scheme on *My Mac*, or on a connected iPhone or iPad.

Open the app and **create an account**. That's your brain.

### 4. Connect Claude
In the app, go to **Settings → Claude connections → Create connection**. The token (`sb_…`) is shown only once.

**Claude Code (every project).** Set two environment variables:
- macOS and Linux, in `~/.zshrc` or `~/.bashrc`:
  ```bash
  export SECOND_BRAIN_URL="https://<your connector domain>"
  export SECOND_BRAIN_TOKEN="sb_…"
  ```
- Windows, in PowerShell (then open a new terminal):
  ```powershell
  [Environment]::SetEnvironmentVariable("SECOND_BRAIN_URL", "https://<your connector domain>", "User")
  [Environment]::SetEnvironmentVariable("SECOND_BRAIN_TOKEN", "sb_…", "User")
  ```

Then, in Claude Code:
```
/plugin marketplace add CharlieNR/2nd-Brain
/plugin install second-brain@second-brain
```
From then on, every session starts with your pinned memories and the project's memories loaded, and Claude saves as it goes. You also get `/remember [text]` (with no text, it saves the session's findings) and `/recall <query>`. On Windows, the plugin's hook runs in Git Bash, which Claude Code for Windows already uses.

If you'd rather not use the plugin, add only the MCP server:
`claude mcp add --transport http --scope user second-brain <URL>/mcp --header "Authorization: Bearer <token>"`

**Claude.ai and Claude Desktop:** go to Settings → Connectors → *Add custom connector* and enter the URL `https://<your connector domain>/mcp/<token>`. Leave the OAuth fields empty.

### 5. Use it instead of built-in memory (optional)
- **Claude Code:** in `~/.claude/settings.json`, set `"autoMemoryEnabled": false`. Then add a global `~/.claude/CLAUDE.md` telling Claude to keep its memory in the 2nd Brain. To copy your existing Claude Code memories across, run `SECOND_BRAIN_URL=… SECOND_BRAIN_TOKEN=… node server/scripts/import-claude-memory.mjs`, which is a dry run, and then run it again with `--apply`. The importer skips anything that looks like a secret and anything already in the brain.
- **Claude.ai:** go to Settings → Capabilities and turn off *Memory*. Then in Settings → Profile → *personal preferences*, add: "Use my 2nd Brain connector as my memory: search it at the start of tasks and save anything worth remembering to it with `remember`, without being asked."

You can revoke a connection in the app's Settings at any time. It stops working within about a minute.

## Security model
- App users sign in with Appwrite email and password. Every row and file carries read, update and delete permissions for its owner only.
- Claude connections use random 256-bit tokens (`sb_…`), and only their SHA-256 hash is stored.
- The connector runs with a short-lived key limited to `rows.*` and `files.*`. It only trusts a row's `userId` if the row also grants that user read permission, so one account can't forge rows for another.
- Treat a connector URL that contains a token like a password. Don't commit `server/.env`, `apple/AppwriteConfig.json` or `windows/config.json`. All three are git-ignored.
- Anyone who knows your Appwrite endpoint and project ID can sign up to it. Once your account exists, you can limit sign-ups in Auth → Security → *Users limit*.

## Development
```bash
cd server && npm test && npm run typecheck   # protocol, tools, auth, isolation, attachments
cd server && node scripts/e2e.mjs            # live test (needs SECOND_BRAIN_URL / SECOND_BRAIN_TOKEN)
cd windows && npm test && npm start          # Windows app: unit tests, then run it (also works on macOS)
```
REST helpers (with a Bearer token): `GET /context?project=X` (markdown used by the SessionStart hook), `GET /api/search?q=…`, and `POST /api/memories` (same fields as `remember`).
