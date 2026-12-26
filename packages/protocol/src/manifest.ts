const textEncoder = new TextEncoder();

function normalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeValue(item));
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).toSorted()) {
    const entry = record[key];
    if (entry !== undefined) {
      sorted[key] = normalizeValue(entry);
    }
  }
  return sorted;
}

export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(normalizeValue(value));
}

function toBytes(input: Uint8Array | string): Uint8Array {
  return typeof input === 'string' ? textEncoder.encode(input) : input;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export async function sha256Hex(input: Uint8Array | string): Promise<string> {
  const bytes = toBytes(input);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

export async function buildManifestEntries(
  files: Record<string, Uint8Array | string>,
): Promise<Array<{ path: string; sha256: string }>> {
  const paths = Object.keys(files).toSorted();
  const entries: Array<{ path: string; sha256: string }> = [];
  for (const filePath of paths) {
    const content = files[filePath];
    if (content === undefined) {
      continue;
    }
    const digest = await sha256Hex(content);
    entries.push({ path: filePath, sha256: digest });
  }
  return entries;
}

export async function buildManifestSha256(
  files: Record<string, Uint8Array | string>,
): Promise<string> {
  const entries = await buildManifestEntries(files);
  return sha256Hex(canonicalizeJson(entries));
}

export async function verifyManifestSha256(
  expectedManifest: string,
  files: Record<string, Uint8Array | string>,
): Promise<{ valid: boolean; mismatches: string[] }> {
  const actual = await buildManifestSha256(files);
  if (actual === expectedManifest) {
    return { valid: true, mismatches: [] };
  }
  return {
    valid: false,
    mismatches: Object.keys(files).toSorted(),
  };
}
