'use strict';

const crypto = require('crypto');
const config = require('../config');

/**
 * Translation of the `adrt` package (ADRTSender / adrt.C0000 / NativeBridge.o)
 * into a cross-cutting server middleware: request signing, validation-cookie
 * binding, integrity gating, and structured audit telemetry.
 */
class MiddlewareValidationLayer {
  constructor(store, secret = config.signingSecret) {
    this.store = store;
    this.secret = secret;
    this.integrityTokens = new Map();
    this.clientKeys = new Map(); // derived browser client key -> expiresAtMs
  }

  sign(bodyBuffer) {
    return crypto.createHmac('sha256', this.secret).update(bodyBuffer).digest('hex');
  }

  /** Issue a scoped, time-limited signing key so the browser never sees the master secret. */
  issueClientKey() {
    const clientId = crypto.randomUUID();
    const clientSecret = crypto.createHmac('sha256', this.secret)
      .update('client:' + clientId).digest('hex');
    const expiresAtMs = Date.now() + config.sessionTtlSec * 1000;
    this.clientKeys.set(clientSecret, expiresAtMs);
    for (const [key, exp] of this.clientKeys) if (exp <= Date.now()) this.clientKeys.delete(key);
    return { clientId, clientSecret, expiresAtMs };
  }

  verifySignature(bodyBuffer, headerValue, timestamp, nonce) {
    if (typeof headerValue !== 'string' || !headerValue.startsWith('Signature ')) return false;
    const provided = headerValue.slice('Signature '.length).trim();
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > config.signatureMaxAgeMs) return false;
    if (!this.store.consumeNonce(nonce, config.signatureMaxAgeMs)) return false;
    const a = Buffer.from(provided, 'utf8');
    const matches = (expected) => {
      const b = Buffer.from(expected, 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    };
    if (matches(this.sign(bodyBuffer))) return true;
    for (const [key, exp] of this.clientKeys) {
      if (exp > Date.now() && matches(crypto.createHmac('sha256', key).update(bodyBuffer).digest('hex'))) {
        return true;
      }
    }
    return false;
  }

  issueIntegrityToken() {
    const token = crypto.randomBytes(24).toString('hex');
    this.integrityTokens.set(token, { issuedAt: Date.now(), expiresAt: Date.now() + config.sessionTtlSec * 1000 });
    return token;
  }

  verifyIntegrity(token) {
    if (!token) return false;
    const rec = this.integrityTokens.get(token);
    if (!rec) return false;
    if (rec.expiresAt <= Date.now()) {
      this.integrityTokens.delete(token);
      return false;
    }
    return true;
  }

  emit(event, sessionId = null, attributes = {}) {
    return this.store.appendLog(
      `[MIDDLEWARE:${event}]${sessionId ? ` session=${sessionId}` : ''}`,
      event === 'STOP' || event === 'BREAKPOINT_HIT' ? 'warn' : 'info',
      sessionId
    );
  }
}

module.exports = { MiddlewareValidationLayer };
