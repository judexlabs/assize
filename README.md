<a href="https://assize.judexlabs.com">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/judexlabs/assize/release/.github/assets/hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/judexlabs/assize/release/.github/assets/hero-light.svg" />
    <img alt="Assize — Controlled (Driver × SUT) ablation eval engine with Ed25519 attestation" src="https://raw.githubusercontent.com/judexlabs/assize/release/.github/assets/hero-light.svg" width="100%" />
  </picture>
</a>

<p align="center">
  <a href="https://assize.judexlabs.com">Web Portal</a> &#183;
  <a href="./INSTALL.md">Install &amp; MCP</a> &#183;
  <a href="./suites">Flagship Suites</a> &#183;
  <a href="https://github.com/orgs/judexlabs/discussions">Discussions</a>
</p>

## Quick Start

```bash
pnpm install && pnpm build
node packages/cli/dist/cli.js validate --strict suites/writing-anti-slop-skill
node packages/cli/dist/cli.js run --fake-driver suites/writing-anti-slop-skill --out /tmp/assize-smoke
node packages/cli/dist/cli.js verify /tmp/assize-smoke
```

See [`INSTALL.md`](./INSTALL.md) for stdio/remote MCP (`https://assize.judexlabs.com/api/mcp`) and multi-harness plugins.

## Three-Tier Judgment Ladder

1. **Tier 1 — Deterministic Hard Gates (veto):** Schemas, `contains`, `anti_slop`, SHA-256 `citation_snapshot`, exit codes, `SARIF`, and `readOnlyPaths` anti-cheat checks.
2. **Tier 2 — Anti-Sycophancy Judging:** Verbatim-quoted binary rubrics and position-swapped blind pairwise A/B comparisons with cross-family judge guardrails.
3. **Tier 3 — Human Calibration:** Contested verdicts stay `INCONCLUSIVE` in the denominator and escalate to human review tracking `Cohen's κ`.

## Core Capabilities

- **Controlled `(Driver × SUT)` ablation:** Measures net gain, tool attribution, `Pass@1` vs `Pass^k`, and token ROI across Agent, Skill, MCP, CLI, and SDK.
- **Immutable attestation:** Emits SHA-256 trace bundles and Ed25519-verifiable report snapshots (`McNemar` / Bootstrap 95% CI).
- **Transparent verification tiers:** Labels every report as `CLOUD-ATTESTED`, `CUSTOM ENDPOINT`, `SELF-REPORTED`, or `DEV · UNVERIFIED`.
- **Official `CC-BY-4.0` suites:** Three `n = 12` Repo-as-Code flagship benchmarks spanning Worker and Cloudflare Sandbox 1.0 execution.

## Suites & Guides

| Resource                                 | Path                                                                   |
| :--------------------------------------- | :--------------------------------------------------------------------- |
| Installation, CLI & MCP setup            | [`INSTALL.md`](./INSTALL.md)                                           |
| Anti-slop writing skill suite (`worker`) | [`suites/writing-anti-slop-skill`](./suites/writing-anti-slop-skill)   |
| 5-arm CLI vs MCP ablation (`sandbox`)    | [`suites/cli-vs-mcp-tool-ablation`](./suites/cli-vs-mcp-tool-ablation) |
| `zod@4.6.6` agent readiness (`sandbox`)  | [`suites/library-agent-readiness`](./suites/library-agent-readiness)   |
| Multi-harness agent plugin               | [`plugins/assize`](./plugins/assize)                                   |

## License

Code, schemas, CLI, MCP servers, web app, plugins, and SDK are **Apache-2.0** ([LICENSE](./LICENSE)). Benchmark suites under `suites/` and documentation are **CC BY 4.0** ([LICENSE-SUITES](./LICENSE-SUITES)). Trademarks are reserved ([NOTICE](./NOTICE)).

---

<p align="center">
  Part of <a href="https://judexlabs.com"><strong>Judex Labs</strong></a> &#183;
  <a href="https://github.com/judexlabs">All Projects</a> &#183;
  <a href="https://judexlabs.com/docs">Docs</a> &#183;
  <a href="https://github.com/orgs/judexlabs/discussions">Discussions</a>
</p>
