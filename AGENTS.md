# For AI agents

- **Installing 2nd Brain for someone?** Follow [`AI_INSTALL.md`](AI_INSTALL.md) step by step. It starts by checking the OS and CPU so you install the right build.
- **Working on the code?** See [`README.md`](README.md): `server/` (MCP connector, TypeScript, `npm test`), `apple/` (SwiftUI, XcodeGen), `windows/` (Electron, `npm test`), `claude-plugin/` (Claude Code plugin).
- Never commit `server/.env`, `apple/AppwriteConfig.json` or `windows/config.json`. They hold deployment settings and keys.
