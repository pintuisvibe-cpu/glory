'use strict';

const crypto = require('crypto');
const config = require('../config');
const { HttpError } = require('../store/memoryStore');
const { fingerprintHash, validateDeviceFingerprint } = require('../models/schemas');

function randomDigits(length) {
  let out = '';
  while (out.length < length) out += crypto.randomBytes(8).readBigUInt64BE().toString().slice(0, length - out.length);
  return out.slice(0, length);
}

/**
 * Implements the `guest:register` -> validation challenge -> `token:grant`
 * request lifecycle mapped from o.P, o.L, com.byp.dts and adrt.C0000.
 */
class SessionService {
  constructor(store, middlewareLayer) {
    this.store = store;
    this.middleware = middlewareLayer;
  }

  createValidationChallenge(deviceFingerprint) {
    const err = validateDeviceFingerprint(deviceFingerprint);
    if (err) throw new HttpError(400, 'INVALID_FINGERPRINT', err);
    const fpHash = fingerprintHash(deviceFingerprint);
    const challengeId = crypto.randomUUID();
    const cookie = `datadome=${crypto.randomBytes(20).toString('hex')}`;
    const record = {
      challengeId,
      fingerprintHash: fpHash,
      validationCookie: cookie,
      issuedAt: Date.now(),
      expiresAt: Date.now() + config.challengeTtlSec * 1000,
      consumed: false
    };
    this.store.saveChallenge(record);
    this.middleware.emit('CONNECT', null, { challengeId });
    return {
      challengeId,
      validationCookie: cookie,
      expiresAt: new Date(record.expiresAt).toISOString(),
      retryAfterMs: 400
    };
  }

  assertValidationCookie(fingerprintHashValue, cookieHeader) {
    if (!cookieHeader || typeof cookieHeader !== 'string') return false;
    const match = cookieHeader.match(/datadome=([^;\s]+)/);
    if (!match) return false;
    const expected = `datadome=${match[1]}`;
    return [...this.store.challenges.values()].some((ch) =>
      ch.fingerprintHash === fingerprintHashValue &&
      ch.validationCookie === expected &&
      ch.expiresAt > Date.now()
    );
  }

  /**
   * POST /api/auth/guest-register
   * Body: { appId, clientType, password, source, deviceFingerprint, challengeId?, validationCookie? }
   */
  guestRegister(body, headers = {}) {
    const fp = body.deviceFingerprint;
    const fpErr = validateDeviceFingerprint(fp);
    if (fpErr) throw new HttpError(400, 'INVALID_FINGERPRINT', fpErr);
    if (body.appId !== config.appId || body.clientType !== config.clientType || body.source !== 2) {
      throw new HttpError(400, 'INVALID_REQUEST', 'appId=100067, clientType=2 and source=2 are required');
    }
    if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 64) {
      throw new HttpError(400, 'INVALID_REQUEST', 'password must be 8..64 characters');
    }

    const fpHash = fingerprintHash(fp);
    const cookie = headers.cookie || body.validationCookie || '';
    const validCookie = this.assertValidationCookie(fpHash, cookie);
    if (!validCookie) {
      const challenge = this.createValidationChallenge(fp);
      throw new HttpError(403, 'VALIDATION_REQUIRED', 'Device validation challenge required before guest:register', {
        challengeId: challenge.challengeId,
        retryAfterMs: challenge.retryAfterMs
      });
    }

    const uid = randomDigits(10);
    this.store.appendLog(`[REGISTER] uid=${uid} device=${fp.oauthDeviceId}`, 'success', null);
    return { code: 0, data: { uid, clientType: config.clientType, appId: config.appId } };
  }

  /**
   * POST /api/auth/token-grant
   * Exchanges uid + device fingerprint for a JWT-like SessionToken bundle.
   */
  tokenGrant(body, headers = {}) {
    const required = ['clientId', 'clientSecret', 'clientType', 'deviceId', 'password', 'responseType', 'uid'];
    for (const key of required) {
      if (body[key] === undefined || body[key] === null || body[key] === '') {
        throw new HttpError(400, 'INVALID_REQUEST', `${key} is required`);
      }
    }
    if (body.clientId !== config.appId || body.clientType !== config.clientType || body.responseType !== 'token') {
      throw new HttpError(400, 'INVALID_REQUEST', 'Unsupported client_id / client_type / response_type');
    }
    const fp = body.deviceFingerprint;
    if (fp) {
      const fpErr = validateDeviceFingerprint(fp);
      if (fpErr) throw new HttpError(400, 'INVALID_FINGERPRINT', fpErr);
      if (fp.oauthDeviceId !== body.deviceId) {
        throw new HttpError(403, 'FINGERPRINT_MISMATCH', 'device_id does not match deviceFingerprint.oauthDeviceId');
      }
      if (!this.assertValidationCookie(fingerprintHash(fp), headers.cookie || body.validationCookie || '')) {
        throw new HttpError(403, 'VALIDATION_REQUIRED', 'Valid validation cookie required');
      }
    }

    const now = Date.now();
    const sessionId = crypto.randomUUID();
    const expiresAt = now + config.sessionTtlSec * 1000;
    const jwtToken = `jwt.${Buffer.from(JSON.stringify({ sid: sessionId, uid: body.uid, exp: expiresAt })).toString('base64url')}.${crypto.createHmac('sha256', config.signingSecret).update(sessionId + body.uid).digest('base64url')}`;
    const tokenBundle = {
      sessionId,
      jwtToken,
      accessToken: crypto.randomBytes(32).toString('hex'),
      openId: crypto.randomBytes(16).toString('hex'),
      uid: String(body.uid),
      deviceId: body.deviceId,
      serverUrl: 'https://api.local/',
      functionalAddrs: '127.0.0.1:39698',
      informationalAddrs: '127.0.0.1:39800',
      releaseVersion: 'OB56',
      clientVersion: '1.135.4',
      aesAk: crypto.randomBytes(16).toString('hex'),
      ivI: crypto.randomBytes(16).toString('hex'),
      serverTime: now,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(expiresAt).toISOString()
    };

    tokenBundle.integrityToken = this.middleware.issueIntegrityToken();

    this.store.saveSession({
      ...tokenBundle,
      fingerprintHash: fp ? fingerprintHash(fp) : '',
      expiresAtMs: expiresAt,
      revoked: false
    });
    this.store.upsertAgent({
      sessionId,
      uid: tokenBundle.uid,
      accountId: tokenBundle.openId,
      name: `Agent_${tokenBundle.uid}`,
      region: (fp && fp.region) || 'BD',
      state: 'IDLE',
      status: 'READY',
      stateVersion: 0,
      fingerprintHash: tokenBundle.fingerprintHash,
      activated: true
    });
    this.middleware.emit('CONNECT', sessionId);
    return tokenBundle;
  }

  refreshSession(sessionId, fingerprintHashValue) {
    const rec = this.store.getSession(sessionId);
    if (!rec || rec.revoked || rec.expiresAtMs <= Date.now()) {
      throw new HttpError(401, 'SESSION_EXPIRED', 'Session has expired or was revoked');
    }
    if (fingerprintHashValue && rec.fingerprintHash && rec.fingerprintHash !== fingerprintHashValue) {
      throw new HttpError(403, 'FINGERPRINT_MISMATCH', 'Fingerprint does not match the active session');
    }
    const expiresAtMs = Date.now() + config.sessionTtlSec * 1000;
    rec.serverTime = Date.now();
    rec.issuedAt = new Date(rec.serverTime).toISOString();
    rec.expiresAtMs = expiresAtMs;
    rec.expiresAt = new Date(expiresAtMs).toISOString();
    rec.accessToken = crypto.randomBytes(32).toString('hex');
    this.store.saveSession(rec);
    return { ...rec };
  }

  revokeSession(sessionId) {
    this.store.revokeSession(sessionId);
    this.middleware.emit('STOP', sessionId);
    return { revoked: true, revokedAt: new Date().toISOString() };
  }
}

module.exports = { SessionService, randomDigits };
