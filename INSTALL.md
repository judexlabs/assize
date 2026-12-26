# Installing Assize

## Prerequisites

- Node.js `>= 24.0.0`
- `pnpm@12.30.1` (for building from source)

## CLI

```bash
pnpm install
pnpm build
node packages/cli/dist/cli.js --help
```

Once published to npm, run directly via:

```bash
npx -y @judexlabs/assize validate --strict ./evals
```

## Local MCP (`stdio`)

Configure any MCP-compatible client to spawn the workspace-jailed local server:

```json
{
  "mcpServers": {
    "assize": {
      "command": "npx",
      "args": ["-y", "@judexlabs/assize", "mcp"]
    }
  }
}
```

## Remote MCP (`HTTP`)

Point remote clients to `https://assize.judexlabs.com/api/mcp` with a scoped Bearer API key (`mcp:read`). Remote calls reject local filesystem paths.

## Multi-Harness Plugins

Copy or install `plugins/assize/` into your harness:

- **Claude Code:** `.claude-plugin/plugin.json` + `.mcp.json`
- **Codex:** `.codex-plugin/plugin.json` + `.mcp.json` + `skills/`
- **Antigravity:** `.antigravity-plugin/plugin.json` + `mcp_config.json` + `rules/AGENTS.md` + `skills/`
