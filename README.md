<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/judexlabs/.github/release/brand/judex-mark-dark.svg" />
    <img alt="Judex Labs" src="https://raw.githubusercontent.com/judexlabs/.github/release/brand/judex-mark-light.svg" width="48" height="48" />
  </picture>
</p>

# Assize

Controlled **`(Driver × SUT)` ablation evaluation engine** for AI agents and the tools they use: **Agent**, **Skill**, **MCP**, **CLI**, and **Library & SDK**.

Assize measures net quality gain, tool attribution, anti-cheat integrity, multi-trial convergence (`Pass@1` vs `Pass^k`), and token/cost ROI across pinned Repo-as-Code suites—emitting immutable SHA-256 trace bundles and Ed25519-verifiable report snapshots.

## Three-Tier Judgment Ladder

1. **Tier 1 — Deterministic Hard Gates (veto):** JSON schemas, `contains`, `anti_slop`, `word_count`, SHA-256 `citation_snapshot`, command exit codes, external verifiers (`SARIF`), and `readOnlyPaths` anti-cheat checks.
2. **Tier 2 — Anti-Sycophancy Judging:** No bare 1–10 scores. Uses verbatim-quoted binary rubrics and position-swapped blind pairwise A/B comparisons with cross-family judge guardrails.
3. **Tier 3 — Human Calibration:** Contested or flipped verdicts stay as `INCONCLUSIVE` in the denominator and escalate to human review tracking `Cohen's κ`.

## Verification Tiers

| Badge              | Meaning                                                                              |
| ------------------ | ------------------------------------------------------------------------------------ |
| `CLOUD-ATTESTED`   | Executed on Assize Workers / Sandbox 1.0 against verified provider endpoints.        |
| `CUSTOM ENDPOINT`  | Cloud-executed with an author-supplied `baseURL` (`CLOUD_EXECUTED_CUSTOM_ENDPOINT`). |
| `SELF-REPORTED`    | Executed locally via CLI and uploaded (`SELF_REPORTED_LOCAL`).                       |
| `DEV · UNVERIFIED` | Single-trial or dev-mode smoke run (`DEV_UNVERIFIED`).                               |

## Quick Start

```bash
pnpm install
pnpm build
pnpm check
node tools/verify-hygiene.mjs

# Validate all three official suites
node packages/cli/dist/cli.js validate --strict suites/writing-anti-slop-skill
node packages/cli/dist/cli.js validate --strict suites/cli-vs-mcp-tool-ablation
node packages/cli/dist/cli.js validate --strict suites/library-agent-readiness

# Offline smoke run and manifest verification
node packages/cli/dist/cli.js run --fake-driver suites/writing-anti-slop-skill --out /tmp/assize-smoke
node packages/cli/dist/cli.js verify /tmp/assize-smoke
```

## Official Flagship Suites (`CC-BY-4.0`, `n = 12` each)

| Suite                             | Auto Tier | Focus                                                                  |
| --------------------------------- | --------- | ---------------------------------------------------------------------- |
| `suites/writing-anti-slop-skill`  | `worker`  | Anti-slop technical writing skill with SHA-256 pinned source fixtures  |
| `suites/cli-vs-mcp-tool-ablation` | `sandbox` | 5-arm baseline / CLI / stdio MCP / CLI+Skill / MCP+Skill mock ablation |
| `suites/library-agent-readiness`  | `sandbox` | `zod@4.6.6` readiness comparing baseline, `llms.txt`, and craft skill  |

## Repository Layout

- `packages/protocol` — Zod v4 schemas, frontmatter loader, SHA-256 manifests, Spotlighting, secret scanning.
- `packages/sdk` — Optional TypeScript authoring helpers (`defineSuite`, `defineTask`, `defineRubric`).
- `packages/core` — Neutral grading, statistics (`McNemar` / Bootstrap 95% CI), Ed25519 attestation, formatters, and runtime drivers.
- `packages/cli` — `assize` CLI (`init`, `validate`, `run`, `grade`, `compare`, `review`, `verify`, `upload`, `login`, `mcp`) and local stdio MCP server.
- `apps/web` — Cloudflare Workers + Workflows + Sandbox 1.0 + D1/R2 web reporting portal and remote `/api/mcp`.
- `plugins/assize` — Multi-harness agent plugin manifests, rules, and skill.
- `suites/` — Official `CC-BY-4.0` Repo-as-Code benchmark suites.

## Licensing

| Scope                                                  | License                                        |
| ------------------------------------------------------ | ---------------------------------------------- |
| Code, schemas, CLI, MCP servers, web app, plugins, SDK | `Apache-2.0` ([LICENSE](LICENSE))              |
| Benchmark suites under `suites/` & documentation       | `CC-BY-4.0` ([LICENSE-SUITES](LICENSE-SUITES)) |
| Trademarks & Judex Labs brand marks                    | All Rights Reserved ([NOTICE](NOTICE))         |

---

<p align="center">
  <strong>Judex Labs Ecosystem:</strong>
  <a href="https://judexlabs.com">judexlabs.com</a> &#183;
  <a href="https://github.com/judexlabs/docket">docket</a> &#183;
  <a href="https://github.com/judexlabs/remand">remand</a> &#183;
  <a href="https://github.com/judexlabs/inquest">inquest</a> &#183;
  <a href="https://github.com/judexlabs/assize">assize</a> &#183;
  <a href="https://github.com/judexlabs/miter">miter</a> &#183;
  <a href="https://github.com/judexlabs/rubric">rubric</a> &#183;
  <a href="https://github.com/judexlabs/website">website</a>
</p>
