# AGENTS.md — Assize

## Visibility & Dual Licensing

`judexlabs/assize` is a **PUBLIC, dual-licensed** repository. Every tracked file,
comment, test fixture, and commit message is publicly visible.

- **Code, schemas, graders, CLI, MCP server, SDK, web app, and tooling:**
  Apache License 2.0 (`Apache-2.0`, see `LICENSE`).
- **Benchmark suites (`suites/`) and documentation:**
  Creative Commons Attribution 4.0 International (`CC BY 4.0`, see `LICENSE-SUITES`).
- **Trademarks & brand assets:** All Rights Reserved (see `NOTICE`).

## Repository Layout

- `packages/protocol` (`@judexlabs/assize-protocol`) — Web-standard Zod v4 schemas, declarative suite loader, SHA-256 manifest helpers, Spotlighting wrapper, SSRF URL guard, and secret scanner.
- `packages/sdk` (`@judexlabs/assize-sdk`) — Thin compile-time TypeScript builder SDK emitting canonical YAML/Markdown suites.
- `packages/core` (`@judexlabs/assize-core`) — Three-tier grading engine, statistical analysis, Ed25519 attestation, formatters, execution drivers, budget guard, and MCP telemetry proxy. _(planned)_
- `packages/cli` (`@judexlabs/assize`) — Local CLI and workspace-jailed stdio MCP server. _(planned)_
- `apps/web` (`@judexlabs/assize-web`) — Cloudflare Workers / Workflows / Sandbox portal using generic OIDC and HTTP billing adapters configured via environment bindings. _(planned)_
- `suites/` — Official public benchmark suites (`CC BY 4.0`). _(planned)_
- `plugins/assize/` — Multi-harness agent plugin. _(planned)_

## Public Hygiene & Security Boundaries

- **Strictly self-contained:** never add relative parent-directory `file:../` dependencies, sibling imports, or references to private repositories or internal domains.
- **Generic identity/billing adapters only:** configure OIDC and credit/key-introspection endpoints strictly via environment variables/bindings.
- **No secrets or machine paths:** never commit API keys, OAuth secrets, `.env` files (other than `.env.example`), `.dev.vars` (other than `.dev.vars.example`), tokens, or local absolute filesystem paths.
- **Runtime neutrality:** keep `packages/protocol`, `packages/sdk`, and runtime-neutral `packages/core` modules free of `node:*` imports so they run identically on Cloudflare Workers and Node 24+.

## Development & Verification

Prerequisites: Node.js `>=24.0.0` and `pnpm@12.30.1`.

```bash
pnpm install
pnpm build
pnpm lint
pnpm format
pnpm test
pnpm check
```

- `pnpm lint` runs `vp check --deny-warnings` (`@judexlabs/remand-lint/oxlint/all`, `vite-plus/prefer-vite-plus-imports`, type-aware TypeScript checks).
- Keep source modules `< 500` lines and `max-exports-per-module <= 6` (barrel/schema overrides are explicit in `vite.config.ts`).
- Import test helpers from `'vite-plus/test'` and avoid test doubles (`vi.fn`, `vi.spyOn`, `vi.mock`).
- Inspect `git status` and `git diff` before committing. Do not push or deploy without explicit user confirmation.
