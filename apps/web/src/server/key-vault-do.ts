export interface KeyVaultStorage {
  get: <T>(key: string) => Promise<T | undefined>;
  put: (key: string, value: unknown) => Promise<void>;
  deleteAll: () => Promise<void>;
  setAlarm: (scheduledTime: number) => Promise<void>;
}

interface SealedEntry {
  ivBase64: string;
  ciphertextBase64: string;
  expiresAtMs: number;
  hmacSecretBase64: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += String.fromCodePoint(byte);
  }
  return btoa(out);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.codePointAt(i) ?? 0;
  }
  return out;
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesKey(kekSecret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', toBuffer(textEncoder.encode(kekSecret)));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function signHmacHex(secretBase64: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    toBuffer(fromBase64(secretBase64)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, toBuffer(textEncoder.encode(message))),
  );
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function createKeyVaultController(storage: KeyVaultStorage, kekSecret: string) {
  const LEASE_KEY = 'sealed_byok_lease';

  return {
    storeLease: async (params: {
      apiKey: string;
      maxRunWallTimeMs: number;
      nowMs?: number;
    }): Promise<{ expiresAtMs: number }> => {
      const now = params.nowMs ?? Date.now();
      const expiresAtMs = now + params.maxRunWallTimeMs + 5 * 60_000;
      const aesKey = await deriveAesKey(kekSecret);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const hmacBytes = crypto.getRandomValues(new Uint8Array(32));
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: toBuffer(iv) },
        aesKey,
        toBuffer(textEncoder.encode(params.apiKey)),
      );
      const entry: SealedEntry = {
        ivBase64: toBase64(iv),
        ciphertextBase64: toBase64(new Uint8Array(encrypted)),
        expiresAtMs,
        hmacSecretBase64: toBase64(hmacBytes),
      };
      await storage.put(LEASE_KEY, entry);
      await storage.setAlarm(expiresAtMs);
      return { expiresAtMs };
    },

    getDecryptedKey: async (nowMs = Date.now()): Promise<string> => {
      const entry = await storage.get<SealedEntry>(LEASE_KEY);
      if (!entry || nowMs >= entry.expiresAtMs) {
        await storage.deleteAll();
        throw new Error('BYOK_LEASE_EXPIRED');
      }
      const aesKey = await deriveAesKey(kekSecret);
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toBuffer(fromBase64(entry.ivBase64)) },
        aesKey,
        toBuffer(fromBase64(entry.ciphertextBase64)),
      );
      return textDecoder.decode(plain);
    },

    issueOutboundToken: async (params: {
      runId: string;
      trialId: string;
      ttlMs: number;
      nowMs?: number;
    }): Promise<string> => {
      const entry = await storage.get<SealedEntry>(LEASE_KEY);
      const now = params.nowMs ?? Date.now();
      if (!entry || now >= entry.expiresAtMs) {
        throw new Error('BYOK_LEASE_EXPIRED');
      }
      const exp = Math.min(entry.expiresAtMs, now + params.ttlMs);
      const payload = `${params.runId}.${params.trialId}.${exp}`;
      const sig = await signHmacHex(entry.hmacSecretBase64, payload);
      return `${payload}.${sig}`;
    },

    verifyOutboundToken: async (
      token: string,
      expectedRunId: string,
      expectedTrialId: string,
      nowMs = Date.now(),
    ): Promise<boolean> => {
      const entry = await storage.get<SealedEntry>(LEASE_KEY);
      if (!entry || nowMs >= entry.expiresAtMs) {
        return false;
      }
      const parts = token.split('.');
      if (parts.length !== 4) return false;
      const [runId, trialId, expStr, sig] = parts;
      if (!runId || !trialId || !expStr || !sig) return false;
      if (runId !== expectedRunId || trialId !== expectedTrialId) return false;
      const exp = Number(expStr);
      if (!Number.isFinite(exp) || nowMs >= exp) return false;
      const expectedSig = await signHmacHex(
        entry.hmacSecretBase64,
        `${runId}.${trialId}.${expStr}`,
      );
      return timingSafeEqual(sig, expectedSig);
    },

    wipe: async (): Promise<void> => {
      await storage.deleteAll();
    },

    alarm: async (): Promise<void> => {
      await storage.deleteAll();
    },
  };
}
