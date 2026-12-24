'use strict';

const crypto = require('crypto');
const config = require('../config');
const { HttpError } = require('../store/memoryStore');
const { fingerprintHash, validateDeviceFingerprint } = require('../models/schemas');

function requestContext(req, _res, next) {
  req.requestId = crypto.randomUUID();
  if (req.rawBody === undefined) req.rawBody = Buffer.alloc(0);
  if (req.headers['x-device-fingerprint']) {
    try {
      const fp = JSON.parse(Buffer.from(req.headers['x-device-fingerprint'], 'base64url').toString('utf8'));
      if (!validateDeviceFingerprint(fp)) {
        req.deviceFingerprint = fp;
        req.fingerprintHash = fingerprintHash(fp);
      }
    } catch (_err) {
      req.fingerprintHash = req.headers['x-device-fingerprint'].slice(0, 64);
    }
  }
  next();
}

function signatureGuard(middlewareLayer) {
  return function verifyRequestSignature(req, _res, next) {
    if (req.path === '/health') return next();
    const ok = middlewareLayer.verifySignature(
      req.rawBody || Buffer.alloc(0),
      req.headers.authorization,
      req.headers['x-request-timestamp'],
      req.headers['x-request-nonce']
    );
    if (!ok) {
      return next(new HttpError(401, 'INVALID_SIGNATURE', 'Missing or invalid Signature header / nonce'));
    }
    if (!req.fingerprintHash && req.body && req.body.deviceFingerprint) {
      req.fingerprintHash = fingerprintHash(req.body.deviceFingerprint);
    }
    return next();
  };
}

function requireSession(store) {
  return function resolveSession(req, _res, next) {
    const authHeader = req.headers.authorization || '';
    const token = req.headers['x-session-token']
      || (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null);
    if (!token) return next(new HttpError(401, 'SESSION_REQUIRED', 'Session token is required'));
    const session = store.getSessionByToken(token);
    if (!session || session.revoked || session.expiresAtMs <= Date.now()) {
      return next(new HttpError(401, 'SESSION_EXPIRED', 'Session token is expired or revoked'));
    }
    if (session.fingerprintHash && req.fingerprintHash && session.fingerprintHash !== req.fingerprintHash) {
      return next(new HttpError(403, 'FINGERPRINT_MISMATCH', 'Device fingerprint is not bound to this session'));
    }
    req.sessionRecord = session;
    return next();
  };
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Request-Id', req.requestId);
  next();
}

module.exports = { requestContext, signatureGuard, requireSession, securityHeaders, config };
