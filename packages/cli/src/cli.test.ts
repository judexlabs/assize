import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateEd25519KeyPair, signAttestation } from '@judexlabs/assize-core';
import { buildManifestSha256 } from '@judexlabs/assize-protocol';
import { describe, expect, it } from 'vite-plus/test';
import { runCli } from './cli.ts';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'assize-cli-'));
}

function captureIo() {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: (line: string) => {
        stdout += `${line}\n`;
      },
      stderr: (line: string) => {
        stderr += `${line}\n`;
      },
    },
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

describe('assize CLI end-to-end workflow', () => {
  it('runs init, validate, run, grade, compare, verify, and login cleanly', async () => {
    const tmp = makeTmpDir();
    const suiteDir = path.join(tmp, 'evals');
    const bundleDir = path.join(tmp, 'bundle');
    const configPath = path.join(tmp, 'config.json');

    try {
      const cap1 = captureIo();
      const initCode = await runCli(['init', '--dir', suiteDir, '--template', 'writing'], cap1.io);
      expect(initCode).toBe(0);

      const cap2 = captureIo();
      const validCode = await runCli(['validate', suiteDir], cap2.io);
      expect(validCode).toBe(0);

      fs.writeFileSync(path.join(suiteDir, 'assize.yaml'), 'name: [broken');
      const capBad = captureIo();
      const badCode = await runCli(['validate', suiteDir], capBad.io);
      expect(badCode).toBe(2);

      const suiteDir2 = path.join(tmp, 'evals2');
      await runCli(['init', '--dir', suiteDir2, '--template', 'writing'], captureIo().io);

      const capRun = captureIo();
      const runCode = await runCli(
        ['run', suiteDir2, '--out', bundleDir, '--fake-driver'],
        capRun.io,
      );
      expect(runCode).toBe(0);
      expect(fs.existsSync(path.join(bundleDir, 'bundle.json'))).toBe(true);
      expect(fs.existsSync(path.join(bundleDir, 'manifest.sha256'))).toBe(true);

      const capGrade = captureIo();
      const gradeCode = await runCli(['grade', bundleDir, '--offline-only'], capGrade.io);
      expect([0, 1, 3]).toContain(gradeCode);

      const capCmp = captureIo();
      const cmpCode = await runCli(['compare', bundleDir, '--format', 'json'], capCmp.io);
      expect([0, 1, 3]).toContain(cmpCode);
      expect(JSON.parse(capCmp.getStdout()).suiteName).toBeDefined();

      const { publicKeySpkiBase64, privateKeyPkcs8Base64 } = await generateEd25519KeyPair();
      const manifestSha = fs.readFileSync(path.join(bundleDir, 'manifest.sha256'), 'utf8').trim();
      const envelope = await signAttestation(
        {
          schemaVersion: '1.0',
          bundleId: 'bnd_signed',
          suiteHash: await buildManifestSha256({ a: '1' }),
          manifestSha256: manifestSha,
          mode: 'verified',
          verificationTier: 'CLOUD_ATTESTED',
          providerProvenance: [],
          verdictHash: manifestSha,
          executedAt: '2026-12-26T10:00:00.000Z',
          keyId: 'k-test',
        },
        privateKeyPkcs8Base64,
      );
      fs.writeFileSync(path.join(bundleDir, 'attestation.json'), JSON.stringify(envelope, null, 2));
      const pubKeyPath = path.join(tmp, 'pub.key');
      fs.writeFileSync(pubKeyPath, publicKeySpkiBase64);

      const capVerifyOk = captureIo();
      expect(await runCli(['verify', bundleDir, '--public-key', pubKeyPath], capVerifyOk.io)).toBe(
        0,
      );

      fs.appendFileSync(path.join(bundleDir, 'bundle.json'), ' ');
      const capVerifyBad = captureIo();
      expect(await runCli(['verify', bundleDir, '--public-key', pubKeyPath], capVerifyBad.io)).toBe(
        1,
      );

      const prevEnv = process.env['ASSIZE_CONFIG_PATH'];
      process.env['ASSIZE_CONFIG_PATH'] = configPath;
      try {
        const capLogin = captureIo();
        const loginCode = await runCli(
          ['login', '--issuer', 'https://auth.example.com', '--api-key', 'tok_example_12345'],
          capLogin.io,
        );
        expect(loginCode).toBe(0);
        const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        expect(saved.issuer).toBe('https://auth.example.com');
      } finally {
        if (prevEnv === undefined) {
          delete process.env['ASSIZE_CONFIG_PATH'];
        } else {
          process.env['ASSIZE_CONFIG_PATH'] = prevEnv;
        }
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
