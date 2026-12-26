import fs from 'node:fs';
import path from 'node:path';
import {
  buildManifestSha256,
  DEFAULT_MAX_SUITE_BYTES,
  TraceBundleSchema,
  TrialVerdictSchema,
  type TraceBundle,
  type TrialVerdict,
} from '@judexlabs/assize-protocol';

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.wrangler', '.tanstack', 'dist']);

export function readDirectoryFiles(
  rootDir: string,
  options?: { maxBytes?: number },
): Record<string, Uint8Array> {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_SUITE_BYTES;
  const resolvedRoot = path.resolve(rootDir);
  const files: Record<string, Uint8Array> = {};
  let totalBytes = 0;

  const walk = (dir: string) => {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .toSorted((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const fullPath = path.join(dir, entry.name);
      const data = fs.readFileSync(fullPath);
      totalBytes += data.byteLength;
      if (totalBytes > maxBytes) {
        throw new Error(`Directory exceeds maximum uncompressed size of ${maxBytes} bytes`);
      }
      const rel = path.relative(resolvedRoot, fullPath).replaceAll('\\', '/');
      files[rel] = new Uint8Array(data);
    }
  };

  walk(resolvedRoot);
  return files;
}

export async function writeTraceBundleDir(
  outDir: string,
  bundle: Omit<TraceBundle, 'manifestSha256'>,
  files: Record<string, string>,
): Promise<TraceBundle> {
  const resolved = path.resolve(outDir);
  fs.mkdirSync(resolved, { recursive: true });
  for (const [relPath, content] of Object.entries(files)) {
    const target = path.join(resolved, relPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
  }

  const prelimBundle = TraceBundleSchema.parse({ ...bundle, manifestSha256: '0'.repeat(64) });
  const prelimJson = JSON.stringify(prelimBundle, null, 2);
  const manifestInput: Record<string, string> = { ...files };
  manifestInput['bundle.json'] = prelimJson;
  const manifestSha256 = await buildManifestSha256(manifestInput);
  const finalJson = prelimJson.replace('0'.repeat(64), manifestSha256);
  const finalBundle = TraceBundleSchema.parse(JSON.parse(finalJson));
  fs.writeFileSync(path.join(resolved, 'bundle.json'), finalJson);
  fs.writeFileSync(path.join(resolved, 'manifest.sha256'), `${manifestSha256}\n`, 'utf8');
  return finalBundle;
}

export function readTraceBundleDir(bundleDir: string): {
  bundle: TraceBundle;
  manifestSha256: string;
  verdicts: TrialVerdict[];
  filesForManifest: Record<string, string>;
} {
  const resolved = path.resolve(bundleDir);
  const rawBundleText = fs.readFileSync(path.join(resolved, 'bundle.json'), 'utf8');
  const bundle = TraceBundleSchema.parse(JSON.parse(rawBundleText));
  const manifestSha256 = fs.readFileSync(path.join(resolved, 'manifest.sha256'), 'utf8').trim();

  const verdictsPath = path.join(resolved, 'verdicts.json');
  const verdicts = fs.existsSync(verdictsPath)
    ? (JSON.parse(fs.readFileSync(verdictsPath, 'utf8')) as unknown[]).map((item) =>
        TrialVerdictSchema.parse(item),
      )
    : [];

  const filesForManifest: Record<string, string> = {};
  const allFiles = readDirectoryFiles(resolved);
  const decoder = new TextDecoder();
  for (const [rel, bytes] of Object.entries(allFiles)) {
    if (rel === 'manifest.sha256' || rel === 'attestation.json' || rel === 'verdicts.json') {
      continue;
    }
    if (rel === 'bundle.json') {
      const raw = decoder.decode(bytes);
      filesForManifest['bundle.json'] = raw.replace(
        /"manifestSha256":\s*"[0-9a-f]{64}"/,
        `"manifestSha256": "${'0'.repeat(64)}"`,
      );
      continue;
    }
    filesForManifest[rel] = decoder.decode(bytes);
  }

  return { bundle, manifestSha256, verdicts, filesForManifest };
}

export function writeVerdictsFile(bundleDir: string, verdicts: TrialVerdict[]): void {
  fs.writeFileSync(
    path.join(path.resolve(bundleDir), 'verdicts.json'),
    JSON.stringify(verdicts, null, 2),
  );
}
