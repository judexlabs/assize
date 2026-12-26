# Tool Discovery & Minimal-Call Skill

1. Query the local mock fixture interface before writing conclusions.
2. Prefer exact ID lookups (`docket_get_case` or `/cases/<id>`) when the task names a case ID.
3. Return structured JSON summarizing `id`, `status`, and `fatalRisk` with zero fabricated entries.
