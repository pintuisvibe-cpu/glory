'use strict';

const crypto = require('crypto');

const ENGINE_STATES = Object.freeze(['IDLE', 'ACTIVE', 'COLLECTING']);
const AGENT_STATUSES = Object.freeze([
  'READY', 'OFFLINE', 'PAUSED', 'LOGGING_IN', 'ONLINE',
  'SEARCHING', 'IN_TEAM', 'IN_MATCH', 'LOGIN_RETRY', 'BANNED'
]);
const ACTIONS = Object.freeze(['START_CYCLE', 'COMPLETE_CYCLE', 'PAUSE', 'RESUME', 'REFRESH_SESSION']);

const DEFAULT_SETTINGS = Object.freeze({
  mode: 'NORMAL_4BOT',
  region: 'BD',
  maxConcurrentMatches: 0,
  maxMatchDurationSec: 1500,
  matchIdleTimeoutSec: 25,
  positionStartDelaySec: 20,
  settingsVer: 2,
  enableHttpPing: true,
  safePlayMode: true
});

const MODE_SQUAD_SIZE = Object.freeze({ NORMAL_4BOT: 4, CAPTAIN_3BOT: 3, SOLO_BR: 1 });

const VALID_TRANSITIONS = Object.freeze({
  IDLE: ['ACTIVE'],
  ACTIVE: ['COLLECTING', 'IDLE'],
  COLLECTING: ['IDLE', 'ACTIVE']
});

function canonicalize(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  return Object.keys(value).sort().reduce((acc, key) => {
    acc[key] = canonicalize(value[key]);
    return acc;
  }, {});
}

function fingerprintHash(deviceFingerprint) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(canonicalize(deviceFingerprint)))
    .digest('hex');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateDeviceFingerprint(fp) {
  if (!isPlainObject(fp)) return 'deviceFingerprint must be an object';
  const requiredStrings = ['oauthDeviceId', 'androidIdHash', 'brand', 'uaModel', 'androidVer'];
  for (const key of requiredStrings) {
    if (typeof fp[key] !== 'string' || fp[key].trim().length === 0) {
      return `deviceFingerprint.${key} is required`;
    }
  }
  if (!/^02-[0-9]{6,24}$/.test(fp.oauthDeviceId)) return 'deviceFingerprint.oauthDeviceId must match ^02-[0-9]{6,24}$';
  for (const key of ['screenWidth', 'screenHeight', 'screenDpi']) {
    if (!Number.isInteger(fp[key]) || fp[key] <= 0) return `deviceFingerprint.${key} must be a positive integer`;
  }
  if (fp.buildFingerprint !== undefined && typeof fp.buildFingerprint !== 'string') {
    return 'deviceFingerprint.buildFingerprint must be a string';
  }
  return null;
}

function normalizeSettings(input = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...(isPlainObject(input) ? input : {}) };
  if (!MODE_SQUAD_SIZE[merged.mode]) merged.mode = DEFAULT_SETTINGS.mode;
  merged.maxConcurrentMatches = Math.min(250, Math.max(0, Number(merged.maxConcurrentMatches) || 0));
  merged.maxMatchDurationSec = Math.min(1800, Math.max(120, Number(merged.maxMatchDurationSec) || 1500));
  merged.matchIdleTimeoutSec = Math.min(120, Math.max(10, Number(merged.matchIdleTimeoutSec) || 25));
  merged.positionStartDelaySec = Math.min(60, Math.max(0, Number(merged.positionStartDelaySec) || 20));
  return merged;
}

function isTransitionAllowed(from, to) {
  return (VALID_TRANSITIONS[from] || []).includes(to);
}

function derivedConcurrency(settings) {
  return settings.maxConcurrentMatches > 0
    ? settings.maxConcurrentMatches
    : MODE_SQUAD_SIZE[settings.mode] || 4;
}

module.exports = {
  ENGINE_STATES,
  AGENT_STATUSES,
  ACTIONS,
  DEFAULT_SETTINGS,
  MODE_SQUAD_SIZE,
  VALID_TRANSITIONS,
  canonicalize,
  fingerprintHash,
  validateDeviceFingerprint,
  normalizeSettings,
  isTransitionAllowed,
  derivedConcurrency,
  isPlainObject
};
