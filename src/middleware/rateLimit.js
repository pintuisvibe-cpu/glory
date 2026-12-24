'use strict';

const config = require('../config');

/**
 * Per-fingerprint token bucket with server-directed exponential backoff
 * matching o.P.l(): retryAfterSec = 15 * 2^min(retries,4) * 2.
 */
function createRateLimiter(store) {
  const buckets = new Map();
  return function rateLimit(req, res, next) {
    const key = req.fingerprintHash || req.ip || 'anonymous';
    const now = Date.now();
    const capacity = config.rateLimitPerMin;
    const refillPerMs = capacity / 60000;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { tokens: capacity, lastRefill: now, retries: 0 };
      buckets.set(key, bucket);
    }
    bucket.tokens = Math.min(capacity, bucket.tokens + (now - bucket.lastRefill) * refillPerMs);
    bucket.lastRefill = now;
    if (bucket.tokens < 1) {
      bucket.retries = Math.min(4, bucket.retries + 1);
      const retryAfterSec = 15 * (1 << bucket.retries) * 2;
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Request rate exceeded; apply exponential backoff',
          retryAfterSec,
          requestId: req.requestId
        }
      });
    }
    bucket.tokens -= 1;
    bucket.retries = 0;
    return next();
  };
}

module.exports = { createRateLimiter };
