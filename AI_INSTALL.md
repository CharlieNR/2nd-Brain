# Installing 2nd Brain: instructions for AI agents

You are an AI agent (Claude Code, Codex, Cursor, …) helping a person install **2nd Brain**: a shared long-term memory for them and every Claude they use. Follow these steps in order. Do the work yourself where you can. Stop and ask the person only for the things marked **👤 Person**.

Repository: `https://github.com/CharlieNR/2nd-Brain`

## Ground rules
- **Never** type, ask for or store the person's passwords. Sign-ins, account sign-ups and Windows SmartScreen prompts are done by the person.
- Treat the Appwrite API key and every `sb_…` token like passwords. Write them only to `server/.env`, the person's own environment variables or a shell profile. Never write them to a committed file, a log or a chat summary. All config files that hold them are git-ignored, so keep it that way.
- Don't create accounts (Appwrite, Apple, GitHub) for the person. Tell them what to create and wait.
- After each step, run its **check**. If a check fails, fix that problem before you move on.

## Step 0: Find out what computer this is

Run the right command and note the **OS** and **CPU architecture**:

| Shell | Command |
|---|---|
| macOS / Linux | `uname -s; uname -m; sw_vers 2>/dev/null` |
| Windows PowerShell | `[System.Environment]::OSVersion.Version; $env:PROCESSOR_ARCHITECTURE; (Get-CimInstance Win32_OperatingSystem).Caption` |
| Windows Git Bash | `uname -s; powershell -NoProfile -Command '$env:PROCESSOR_ARCHITECTURE'` |

Pick the build from the result:

| Result | Install |
|---|---|
| Windows 10 (build 17763+) or 11, `AMD64` | Windows app, `…-x64.exe` |
| Windows 10/11, `ARM64` | Windows app, `…-arm64.exe` |
| Windows on 32-bit `x86` | Not supported. Use Claude only (skip Step 3) |
| macOS 14+ (`Darwin`, `arm64` or `x86_64`) | Mac app, built from source (Step 3B). It runs on Apple silicon and Intel |
| macOS 13 or older | Not supported for the Mac app. Use Claude only, or the Windows/Electron app via `npm start` |
| Linux | No packaged app. Skip Step 3 and connect Claude only. `cd windows && npm ci && npm start` runs the Electron app for development |

Also check: `node --version` (needs 20+), `git --version`, and on macOS `xcodebuild -version` (Xcode 16+ is needed for the Apple apps).
If something is missing, install it: on macOS with Homebrew (`brew install node xcodegen`), on Windows with `winget install OpenJS.NodeJS.LTS Git.Git`. Ask before installing system-wide software.

Then ask **👤 Person**:
1. Do they already have a 2nd Brain backend? If yes, ask for its **Appwrite endpoint**, **project ID** and **connector URL**, then skip to Step 3.
2. Which devices do they want the app on: this computer, iPhone, iPad?

## Step 1: Get the code
```bash
git clone https://github.com/CharlieNR/2nd-Brain.git
cd 2nd-Brain
```

## Step 2: Create and deploy the backend (new installs only)

**👤 Person:** ask them to:
1. Sign in or sign up at https://cloud.appwrite.io and create a project, for example "2nd Brain".
2. Create an API key in that project (Overview → Integrations → API keys) with the scopes: `databases.read/write`, `tables.read/write`, `columns.read/write`, `indexes.read/write`, `rows.read/write`, `buckets.read/write`, `files.read/write`, `functions.read/write`, `execution.write`, `rules.read`.
3. Give you the **endpoint** (Settings, for example `https://fra.cloud.appwrite.io/v1`), the **project ID** and the **API key**.

Write `server/.env` and make it readable only by the owner (`chmod 600 server/.env` on macOS and Linux):
```
APPWRITE_ENDPOINT=<endpoint>
APPWRITE_PROJECT_ID=<project id>
APPWRITE_API_KEY=<api key>
```
Deploy:
```bash
cd server && npm install && npm test && npm run build && npm run setup
```
The first run creates everything but can't give the function a web address. **👤 Person:** in the Appwrite console, go to Functions → *2nd Brain MCP connector* → Domains → **Add domain**. Use a subdomain of the region's function domain (for example `brain-<random>.fra.appwrite.run`) with the target set to *Active deployment*. Ask them for the domain, add `BRAIN_CONNECTOR_URL=https://<domain>` to `server/.env`, and run `npm run setup` again.

**Check:** `curl -s https://<domain>/health` returns JSON with `"ok":true`. `apple/AppwriteConfig.json` and `windows/config.json` now exist.

## Step 3: Install the app

### 3A: Windows (x64 or ARM64)
Prefer the prebuilt installer that matches the architecture from Step 0:
```powershell
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$rel = Invoke-RestMethod https://api.github.com/repos/CharlieNR/2nd-Brain/releases/latest
$asset = $rel.assets | Where-Object { $_.name -like "2nd-Brain-Setup-*-$arch.exe" } | Select-Object -First 1
$out = Join-Path $env:TEMP $asset.name
Invoke-WebRequest $asset.browser_download_url -OutFile $out
Start-Process $out
```
**👤 Person:** the installer isn't code-signed. If SmartScreen appears, they click *More info → Run anyway* and finish the installer.

A prebuilt installer has no server settings, so on first launch **👤 Person** enters the endpoint, project ID and connector URL. Give them the exact values.

If you'd rather build it, or there's no release, build it here. The server settings are then built in if `windows/config.json` exists:
```powershell
cd windows; npm ci; npm test; npx electron-builder --win nsis --$arch
```
The installer is written to `windows\release\2nd-Brain-Setup-<version>-<arch>.exe`. Run it the same way.

**Check:** "2nd Brain" is in the Start menu and opens to a sign-in screen.

### 3B: Mac (macOS 14+)
1. Ask **👤 Person** for their Apple Developer **Team ID**, from Xcode → Settings → Accounts, or a free personal team. In `apple/project.yml`, set `DEVELOPMENT_TEAM` to it. Change `bundleIdPrefix` and `PRODUCT_BUNDLE_IDENTIFIER` to something unique to them, for example `com.<name>.SecondBrain`.
2. **👤 Person:** in the Appwrite console, Overview → Add platform → Apple, add **macOS**, and also **iOS** if they want iPhone or iPad, with that bundle ID.
3. Build and install:
   ```bash
   cd apple && xcodegen generate
   xcodebuild -project SecondBrain.xcodeproj -scheme SecondBrain -destination 'platform=macOS' \
     -configuration Release -derivedDataPath build -allowProvisioningUpdates build
   mkdir -p ~/Applications && ditto "build/Build/Products/Release/SecondBrain.app" ~/Applications/"2nd Brain.app"
   open ~/Applications/"2nd Brain.app"
   ```
**Check:** the app opens to a sign-in screen. If it says the config is missing, `apple/AppwriteConfig.json` wasn't there at build time. Run Step 2 or create the file with `endpoint`, `projectId`, `databaseId: "brain"` and `connectorUrl`.

### 3C: iPhone / iPad (needs a Mac)
**👤 Person:** connect the device by cable or the same Wi-Fi, unlock it, and trust the Mac. Turn on Developer Mode if iOS asks (Settings → Privacy & Security).
```bash
xcrun devicectl list devices      # note the identifier of each device marked "available"
cd apple && xcodebuild -project SecondBrain.xcodeproj -scheme SecondBrain -destination 'generic/platform=iOS' \
  -configuration Release -derivedDataPath build-ios -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
xcrun devicectl device install app --device <identifier> build-ios/Build/Products/Release-iphoneos/SecondBrain.app
xcrun devicectl device process launch --device <identifier> <your bundle id>
```
A wireless install sometimes drops with "Connection reset by peer". Retry it. **👤 Person:** if iOS says the developer isn't trusted, go to Settings → General → VPN & Device Management → trust the certificate.

### 3D: Create the account
**👤 Person:** open the app, choose **Create an account** and sign up. They then sign in with the same account on their other devices.

## Step 4: Connect Claude Code (every project)

**👤 Person:** in the app, go to Settings → Claude connections, pick *Claude Code* → **Create connection**, and give you the token (`sb_…`). It's shown only once.

Set the environment variables for the person's user:
- macOS / Linux: add these to the shell profile (`~/.zshrc` for zsh, `~/.bashrc` for bash):
  ```bash
  export SECOND_BRAIN_URL="https://<connector domain>"
  export SECOND_BRAIN_TOKEN="sb_…"
  ```
- Windows (PowerShell):
  ```powershell
  [Environment]::SetEnvironmentVariable("SECOND_BRAIN_URL", "https://<connector domain>", "User")
  [Environment]::SetEnvironmentVariable("SECOND_BRAIN_TOKEN", "sb_…", "User")
  ```
- Alternatively, on any OS, put them in the `env` object of `~/.claude/settings.json`, which Claude Code reads for every session.

Install the plugin. In Claude Code, run:
```
/plugin marketplace add CharlieNR/2nd-Brain
/plugin install second-brain@second-brain
```
or add it to `~/.claude/settings.json` without asking the person to type anything:
```json
{
  "extraKnownMarketplaces": { "second-brain": { "source": { "source": "github", "repo": "CharlieNR/2nd-Brain" } } },
  "enabledPlugins": { "second-brain@second-brain": true }
}
```
Merge these keys into the existing file. Don't overwrite other settings, and back the file up first.

**Check:**
```bash
curl -s -H "Authorization: Bearer $SECOND_BRAIN_TOKEN" "$SECOND_BRAIN_URL/context?project=test"
```
This returns markdown, not an error. A **new** Claude Code session should start with a "2nd Brain is connected" message and have the `second-brain` tools.

### Optional: make 2nd Brain Claude Code's only memory
Ask **👤 Person** first. Then:
1. In `~/.claude/settings.json`, set `"autoMemoryEnabled": false`.
2. Create or extend `~/.claude/CLAUDE.md` with: *"My long-term memory is the 2nd Brain (`second-brain` MCP tools). Search it at the start of non-trivial work, save anything worth keeping with `remember` without being asked, and don't write local memory files. Never save secrets."*
3. Copy their existing Claude Code memories across. Do a dry run first and show them the list:
   ```bash
   SECOND_BRAIN_URL=… SECOND_BRAIN_TOKEN=… node server/scripts/import-claude-memory.mjs
   SECOND_BRAIN_URL=… SECOND_BRAIN_TOKEN=… node server/scripts/import-claude-memory.mjs --apply
   ```

## Step 5: Connect Claude.ai / Claude Desktop
**👤 Person**, in the app: create a *Claude.ai* connection and copy the **connector URL** (`https://<domain>/mcp/sb_…`). Then in Claude.ai or Claude Desktop, go to Settings → Connectors → **Add custom connector**, name it "2nd Brain", paste the URL and leave the OAuth fields empty.
Optionally, to make it Claude.ai's only memory, turn off Settings → Capabilities → *Memory*. Then add to personal preferences: *"Use my 2nd Brain connector as my memory: search it at the start of tasks and save anything worth remembering to it with `remember`, without being asked."*

**Check:** ask Claude.ai "What's in my 2nd Brain?" and it calls `brain_overview`.

## Step 6: Report back
Tell the person, in plain words:
- what was installed and where (which app build, for which architecture)
- which Claude apps are connected
- anything they still need to do themselves
- that tokens can be revoked in the app's Settings at any time

Don't repeat tokens or keys in the summary.

## Troubleshooting
| Symptom | Fix |
|---|---|
| `npm run setup` says "maximum number of databases" | The free plan allows 1 database. Reuse the existing `brain` database or delete an unused one. |
| `/health` fails or there's no domain | Add the function domain (Step 2) and re-run `npm run setup`. |
| Apple app: "Invalid Origin" or platform errors | The Appwrite Apple platform's bundle ID must match `PRODUCT_BUNDLE_IDENTIFIER`. |
| Windows app can't sign in | Check the endpoint ends in `/v1` and the project ID is right (app: *Server settings*). |
| Claude Code has no `second-brain` tools | The env vars aren't visible to Claude Code. Open a new terminal, or put them in the `env` of `~/.claude/settings.json`. |
| Hook says the 2nd Brain is unreachable | Check `curl $SECOND_BRAIN_URL/health`. On Windows, make sure Git for Windows (bash and curl) is installed. |
