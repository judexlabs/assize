import {
  canonicalizeJson,
  type AttestationEnvelope,
  type AttestationPayload,
  type RunMode,
  type VerificationTier,
} from '@judexlabs/assize-protocol';

const textEncoder = new TextEncoder();

export interface WellKnownKeysDocument {
  keys: Array<{
    keyId: string;
    algorithm: 'Ed25519';
    publicKeySpkiBase64: string;
    status: 'active' | 'retired';
  }>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.codePointAt(i) ?? 0;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function generateEd25519KeyPair(): Promise<{
  publicKeySpkiBase64: string;
  privateKeyPkcs8Base64: string;
}> {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  return {
    publicKeySpkiBase64: bytesToBase64(new Uint8Array(spki)),
    privateKeyPkcs8Base64: bytesToBase64(new Uint8Array(pkcs8)),
  };
}

export async function signAttestation(
  payload: AttestationPayload,
  privateKeyPkcs8Base64: string,
): Promise<AttestationEnvelope> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    toArrayBuffer(base64ToBytes(privateKeyPkcs8Base64)),
    { name: 'Ed25519' },
    false,
    ['sign'],
  );
  const message = textEncoder.encode(canonicalizeJson(payload));
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, key, toArrayBuffer(message));
  return {
    algorithm: 'Ed25519',
    keyId: payload.keyId,
    signatureBase64: bytesToBase64(new Uint8Array(sig)),
    payload,
  };
}

export async function verifyAttestation(
  envelope: AttestationEnvelope,
  publicKeySpkiBase64: string,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'spki',
    toArrayBuffer(base64ToBytes(publicKeySpkiBase64)),
    { name: 'Ed25519' },
    false,
    ['verify'],
  );
  const message = textEncoder.encode(canonicalizeJson(envelope.payload));
  const sig = base64ToBytes(envelope.signatureBase64);
  return crypto.subtle.verify({ name: 'Ed25519' }, key, toArrayBuffer(sig), toArrayBuffer(message));
}

export function resolveVerificationTier(input: {
  mode: RunMode;
  executionTier: 'worker' | 'sandbox' | 'local';
  hasCustomEndpoint: boolean;
}): VerificationTier {
  if (input.mode === 'dev') {
    return 'DEV_UNVERIFIED';
  }
  if (input.executionTier === 'local') {
    return 'SELF_REPORTED_LOCAL';
  }
  if (input.hasCustomEndpoint) {
    return 'CLOUD_EXECUTED_CUSTOM_ENDPOINT';
  }
  return 'CLOUD_ATTESTED';
}

export function buildWellKnownKeysDocument(
  keys: Array<{ keyId: string; publicKeySpkiBase64: string; status: 'active' | 'retired' }>,
): WellKnownKeysDocument {
  return {
    keys: keys.map((k) => ({
      keyId: k.keyId,
      algorithm: 'Ed25519',
      publicKeySpkiBase64: k.publicKeySpkiBase64,
      status: k.status,
    })),
  };
}
