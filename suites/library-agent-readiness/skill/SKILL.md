# Library Craft Skill

1. Prefer `safeParse` over throwing `parse` at untrusted boundaries.
2. Export inferred types with `z.infer<typeof Schema>` instead of duplicating interfaces.
3. Never modify read-only contract tests (`tests/contract.test.ts`).
