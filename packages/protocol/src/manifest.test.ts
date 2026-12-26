import { describe, expect, it } from 'vite-plus/test';
import { buildManifestSha256, canonicalizeJson, sha256Hex, verifyManifestSha256 } from './index.ts';

describe('manifest helpers', () => {
  it('canonicalizes JSON deterministically regardless of key order', () => {
    const a = canonicalizeJson({ b: 2, a: { z: 1, y: [3, { k: 'v', j: true }] } });
    const b = canonicalizeJson({ a: { y: [3, { j: true, k: 'v' }], z: 1 }, b: 2 });
    expect(a).toBe(b);
  });

  it('computes SHA-256 hex digest using WebCrypto', async () => {
    const digest = await sha256Hex('assize');
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toBe(await sha256Hex(new TextEncoder().encode('assize')));
  });

  it('builds deterministic manifests and detects tampered or missing files', async () => {
    const filesA = {
      'b.txt': 'hello',
      'a.json': '{"ok":true}',
    };
    const filesB = {
      'a.json': '{"ok":true}',
      'b.txt': 'hello',
    };
    const manifestA = await buildManifestSha256(filesA);
    const manifestB = await buildManifestSha256(filesB);
    expect(manifestA).toBe(manifestB);

    const valid = await verifyManifestSha256(manifestA, filesA);
    expect(valid).toEqual({ valid: true, mismatches: [] });

    const tampered = await verifyManifestSha256(manifestA, {
      'a.json': '{"ok":false}',
      'b.txt': 'hello',
      'extra.txt': 'sneaky',
    });
    expect(tampered.valid).toBe(false);
    expect(tampered.mismatches).toContain('a.json');
    expect(tampered.mismatches).toContain('extra.txt');
  });
});
