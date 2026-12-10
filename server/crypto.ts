import crypto from 'node:crypto';
import type { A2AEnvelope, AgentKeyRecord } from '../src/shared/types.ts';

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

export function generateEd25519Keypair(agentId: string, version = 1): AgentKeyRecord {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    _id: `key_${agentId}_v${version}_${crypto.randomBytes(4).toString('hex')}`,
    agentId,
    keyId: `${agentId}:v${version}`,
    publicKeyPem,
    privateKeyPem,
    algorithm: 'Ed25519',
    version,
    active: true,
    createdAt: Date.now(),
  };
}

export function signEnvelopePayload(
  envelopeWithoutSig: Omit<A2AEnvelope, 'signature'>,
  privateKeyPem: string
): string {
  const canonical = canonicalJson({
    id: envelopeWithoutSig.id,
    from: envelopeWithoutSig.from,
    to: envelopeWithoutSig.to,
    intent: envelopeWithoutSig.intent,
    payload: envelopeWithoutSig.payload,
    createdAt: envelopeWithoutSig.createdAt,
  });
  const sig = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKeyPem);
  return sig.toString('base64');
}

export interface EnvelopeVerificationResult {
  valid: boolean;
  reason?: string;
}

const VALID_INTENTS = new Set(['delegate', 'critique', 'vote', 'escalate', 'result']);

export function verifyA2AEnvelope(
  envelope: Partial<A2AEnvelope>,
  registeredAgentIds: Set<string>,
  publicKeyPem: string | undefined,
  options: { maxAgeMs?: number; nowMs?: number } = {}
): EnvelopeVerificationResult {
  if (!envelope || typeof envelope !== 'object') {
    return { valid: false, reason: 'Obálka musí být JSON objekt.' };
  }
  if (!envelope.id || !envelope.from || !envelope.to || !envelope.intent || !envelope.createdAt) {
    return { valid: false, reason: 'Chybí povinná pole obálky (id, from, to, intent, createdAt).' };
  }
  if (!VALID_INTENTS.has(envelope.intent)) {
    return {
      valid: false,
      reason: `Neplatný intent "${String(envelope.intent)}". Povolené: delegate|critique|vote|escalate|result.`,
    };
  }
  if (!registeredAgentIds.has(envelope.to)) {
    return { valid: false, reason: `Příjemce "${envelope.to}" není v registru agentů.` };
  }
  if (!envelope.payload || typeof envelope.payload !== 'object' || Array.isArray(envelope.payload)) {
    return { valid: false, reason: 'Payload musí být kanonizovatelný JSON objekt.' };
  }
  if (!envelope.signature || typeof envelope.signature !== 'string') {
    return { valid: false, reason: 'Chybí Ed25519 podpis (signature).' };
  }

  const createdMs = Date.parse(envelope.createdAt);
  if (!Number.isFinite(createdMs)) {
    return { valid: false, reason: 'Neplatný ISO timestamp createdAt.' };
  }
  const nowMs = options.nowMs ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? 5 * 60 * 1000;
  if (Math.abs(nowMs - createdMs) > maxAgeMs) {
    return {
      valid: false,
      reason: 'Obálka je expirovaná nebo má nepovolený časový posun (max 300 s).',
    };
  }

  if (!publicKeyPem) {
    return { valid: false, reason: `Pro odesílatele "${envelope.from}" není registrován veřejný Ed25519 klíč.` };
  }

  try {
    const canonical = canonicalJson({
      id: envelope.id,
      from: envelope.from,
      to: envelope.to,
      intent: envelope.intent,
      payload: envelope.payload,
      createdAt: envelope.createdAt,
    });
    const sigBuf = Buffer.from(envelope.signature, 'base64');
    if (sigBuf.length !== 64) {
      return { valid: false, reason: 'Neplatná délka Ed25519 podpisu (očekáváno 64 bajtů).' };
    }
    const ok = crypto.verify(null, Buffer.from(canonical, 'utf8'), publicKeyPem, sigBuf);
    if (!ok) {
      return { valid: false, reason: 'Neplatný Ed25519 podpis nad kanonickým JSON payloadem.' };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      reason: `Chyba kryptografického ověření: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
