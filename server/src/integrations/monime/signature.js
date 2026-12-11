import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

// Verifies a Monime webhook, exactly as Monime's HMAC guide describes:
//   header  monime-signature: t=<unix seconds>,v1=<base64>
//   signed  `${t}_${rawBody}`  (an underscore, over the raw bytes, before any JSON parsing)
//   HMAC-SHA256 with the webhook's secret, base64-encoded, compared in constant time
//   replay window: reject if now - t > 300 s, or if t - now > 60 s.
// Monime documents a second method for webhooks that were created with a key pair: the same signed string, but
// `v1` is an ECDSA P-256 signature (SHA-256) checked against the webhook's public key (PEM). Pass `publicKey` to use
// it. The docs don't say how the signature bytes are encoded, so both DER and raw r||s are accepted: the public key
// is the trust anchor either way, so being lenient about the encoding costs nothing.
const MAX_AGE_S = 300;
const MAX_SKEW_S = 60;

export function verifyMonimeSignature({ header, rawBody, secret, publicKey, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (!header || !(secret || publicKey) || !Buffer.isBuffer(rawBody)) return { ok: false, reason: 'missing' };
  const parts = Object.fromEntries(String(header).split(',').map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1) return { ok: false, reason: 'malformed' };
  if (nowSeconds - t > MAX_AGE_S || t - nowSeconds > MAX_SKEW_S) return { ok: false, reason: 'timestamp' };

  const signed = Buffer.concat([Buffer.from(`${t}_`), rawBody]);
  if (publicKey) {
    let key;
    try { key = createPublicKey(publicKey.replace(/\\n/g, '\n')); } catch { return { ok: false, reason: 'bad key' }; }
    const sig = Buffer.from(parts.v1, 'base64');
    const good = ['der', 'ieee-p1363'].some((dsaEncoding) => { try { return verify('sha256', signed, { key, dsaEncoding }, sig); } catch { return false; } });
    return good ? { ok: true } : { ok: false, reason: 'mismatch' };
  }

  const expected = createHmac('sha256', secret).update(signed).digest();
  let given;
  try { given = Buffer.from(parts.v1, 'base64'); } catch { return { ok: false, reason: 'malformed' }; }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'mismatch' };
  return { ok: true };
}

// For tests and tooling: builds a header the same way Monime would.
export function signMonimePayload({ rawBody, secret, t = Math.floor(Date.now() / 1000) }) {
  const v1 = createHmac('sha256', secret).update(Buffer.concat([Buffer.from(`${t}_`), Buffer.from(rawBody)])).digest('base64');
  return `t=${t},v1=${v1}`;
}
