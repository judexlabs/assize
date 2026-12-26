import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { runHygieneChecks } from './verify-hygiene.mjs';

describe('Assize repository hygiene gate', () => {
  it('passes all public hygiene, manifest version, neutral package, and flagship suite checks', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const result = await runHygieneChecks(repoRoot);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
