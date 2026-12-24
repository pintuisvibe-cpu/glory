'use strict';

function intEnv(name, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const config = Object.freeze({
  port: intEnv('PORT', 3000, 1, 65535),
  host: process.env.HOST || '0.0.0.0',
  signingSecret: process.env.SIGNING_SECRET || 'dev-only-change-me',
  sessionTtlSec: intEnv('SESSION_TTL_SEC', 3600, 60),
  challengeTtlSec: intEnv('CHALLENGE_TTL_SEC', 300, 30),
  rateLimitPerMin: intEnv('RATE_LIMIT_PER_MIN', 60, 1),
  maxWorkers: intEnv('MAX_WORKERS', 250, 1, 250),
  logRingSize: intEnv('LOG_RING_SIZE', 250, 10),
  redisUrl: process.env.REDIS_URL || '',
  signatureMaxAgeMs: 300000,
  networkDebounceMs: 4000,
  statusThrottleMs: 2500,
  appId: 100067,
  clientType: 2,
  validationSdkVersion: '1.13.9',
  validationSdkBuild: '4.0.42'
});

module.exports = config;
