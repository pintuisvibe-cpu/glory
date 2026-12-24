'use strict';

const { EventEmitter } = require('events');
const { normalizeSettings, isTransitionAllowed } = require('../models/schemas');

class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/**
 * Development store implementing the same contract as the production RedisStore:
 * atomic stateVersion compare-and-swap, per-key async locks, TTL records,
 * idempotency cache, bounded log ring, and observer notifications.
 */
class MemoryStore {
  constructor({ logRingSize = 250 } = {}) {
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(0);
    this.logRingSize = logRingSize;
    this.engine = {
      state: 'IDLE',
      version: 1,
      startedAt: null,
      stoppedAt: null,
      settings: normalizeSettings(),
      telemetry: {
        clanId: '', clanName: '', captainUid: '', level: 1, capacity: 55,
        memberCount: 0, region: 'BD', honorPoints: 0, totalGlory: 0,
        weeklyGlory: 0, totalGained: 0, weeklyGained: 0, nextRewardAt: 0, fetchedAt: 0
      }
    };
    this.agents = new Map();       // sessionId -> ClientAgent
    this.sessions = new Map();     // sessionId -> SessionRecord
    this.tokens = new Map();       // jwtToken -> sessionId
    this.challenges = new Map();   // challengeId -> ChallengeRecord
    this.idempotency = new Map();  // key -> { result, expiresAt }
    this.locks = new Map();        // key -> Promise chain
    this.nonces = new Map();       // nonce -> expiresAt
    this.logs = [];
  }

  // ---- locking -----------------------------------------------------------
  async withLock(key, fn) {
    const previous = this.locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    const chain = previous.then(() => current);
    this.locks.set(key, chain);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      // Once the tail promise settles and no new waiter chained onto it, drop the entry.
      chain.then(() => {
        if (this.locks.get(key) === chain) this.locks.delete(key);
      });
    }
  }

  // ---- observers / logs --------------------------------------------------
  addObserver(listener) {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }

  notify(event) {
    this.emitter.emit('event', event);
  }

  appendLog(message, level = 'info', sessionId = null) {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(sessionId ? { sessionId } : {})
    };
    this.logs.push(entry);
    if (this.logs.length > this.logRingSize) this.logs.splice(0, this.logs.length - this.logRingSize);
    this.notify({ type: 'log-added', entry });
    return entry;
  }

  listLogs({ limit = 50, cursor, level } = {}) {
    let entries = this.logs.slice();
    if (level) entries = entries.filter((e) => e.level === level);
    if (cursor) {
      const idx = entries.findIndex((e) => e.timestamp === cursor);
      if (idx >= 0) entries = entries.slice(idx + 1);
    }
    const take = Math.min(200, Math.max(1, Number(limit) || 50));
    const page = entries.slice(0, take);
    return {
      entries: page,
      ...(entries.length > take ? { nextCursor: page[page.length - 1].timestamp } : {})
    };
  }

  // ---- idempotency & nonce ----------------------------------------------
  getIdempotentResult(key) {
    if (!key) return null;
    const rec = this.idempotency.get(key);
    if (!rec) return null;
    if (rec.expiresAt <= Date.now()) {
      this.idempotency.delete(key);
      return null;
    }
    return rec.result;
  }

  setIdempotentResult(key, result, ttlMs = 86400000) {
    if (key) this.idempotency.set(key, { result, expiresAt: Date.now() + ttlMs });
  }

  consumeNonce(nonce, maxAgeMs) {
    if (!nonce) return false;
    const now = Date.now();
    for (const [k, exp] of this.nonces) if (exp <= now) this.nonces.delete(k);
    if (this.nonces.has(nonce)) return false;
    this.nonces.set(nonce, now + maxAgeMs);
    return true;
  }

  // ---- engine ------------------------------------------------------------
  getEngine() {
    return {
      state: this.engine.state,
      version: this.engine.version,
      startedAt: this.engine.startedAt,
      stoppedAt: this.engine.stoppedAt,
      settings: { ...this.engine.settings },
      telemetry: { ...this.engine.telemetry },
      activeWorkers: this.countActiveWorkers(),
      maxWorkers: this.engine.settings.maxConcurrentMatches > 0
        ? this.engine.settings.maxConcurrentMatches
        : this.engine.settings.mode === 'SOLO_BR' ? 1 : this.engine.settings.mode === 'CAPTAIN_3BOT' ? 3 : 4,
      agents: this.listAgents().agents
    };
  }

  updateSettings(patch) {
    this.engine.settings = normalizeSettings({ ...this.engine.settings, ...patch });
    this.engine.version += 1;
    return { ...this.engine.settings };
  }

  setEngineState(nextState) {
    if (!isTransitionAllowed(this.engine.state, nextState) && this.engine.state !== nextState) {
      throw new HttpError(409, 'STATE_CONFLICT', `Engine cannot transition ${this.engine.state} -> ${nextState}`);
    }
    const prev = this.engine.state;
    const now = new Date().toISOString();
    this.engine.state = nextState;
    this.engine.version += 1;
    if (nextState === 'ACTIVE') this.engine.startedAt = now;
    if (nextState === 'IDLE') this.engine.stoppedAt = now;
    this.notify({ type: 'state-changed', scope: 'engine', from: prev, to: nextState, version: this.engine.version });
    return this.getEngine();
  }

  // ---- agents ------------------------------------------------------------
  upsertAgent(agent) {
    const record = {
      uid: '',
      accountId: '',
      name: '',
      region: 'BD',
      groupId: 'group_1',
      clanId: '',
      clanStatus: '',
      state: 'IDLE',
      status: 'READY',
      stateVersion: 0,
      activeMatches: 0,
      matchesPlayed: 0,
      level: 1,
      exp: 0,
      likes: 0,
      lastMatchTime: 'Ready',
      isPaused: false,
      activated: true,
      squadLeader: false,
      fingerprintHash: '',
      ...agent
    };
    this.agents.set(record.sessionId, record);
    return { ...record };
  }

  getAgent(sessionId) {
    const rec = this.agents.get(sessionId);
    return rec ? { ...rec } : null;
  }

  listAgents({ state, groupId, limit = 250 } = {}) {
    let agents = [...this.agents.values()].map((a) => ({ ...a }));
    if (state) agents = agents.filter((a) => a.state === state);
    if (groupId) agents = agents.filter((a) => a.groupId === groupId);
    const take = Math.min(1000, Math.max(1, Number(limit) || 250));
    return { agents: agents.slice(0, take), total: agents.length };
  }

  countActiveWorkers() {
    let count = 0;
    for (const agent of this.agents.values()) if (agent.state === 'ACTIVE') count += 1;
    return count;
  }

  async transitionAgent(sessionId, targetState, { expectedVersion, statusPatch = {}, engineRunning = true } = {}) {
    return this.withLock(`agent:${sessionId}`, () => {
      const agent = this.agents.get(sessionId);
      if (!agent) throw new HttpError(404, 'SESSION_NOT_FOUND', `Unknown sessionId ${sessionId}`);
      if (targetState === 'ACTIVE' && !engineRunning) {
        throw new HttpError(503, 'ENGINE_STOPPED', 'Automation Engine is not running');
      }
      if (expectedVersion !== undefined && agent.stateVersion !== expectedVersion) {
        throw new HttpError(409, 'STATE_CONFLICT', `Version mismatch: expected ${expectedVersion}, current ${agent.stateVersion}`);
      }
      if (agent.state !== targetState && !isTransitionAllowed(agent.state, targetState)) {
        throw new HttpError(409, 'STATE_CONFLICT', `Agent cannot transition ${agent.state} -> ${targetState}`);
      }
      const from = agent.state;
      if (from !== targetState) agent.stateVersion += 1;
      agent.state = targetState;
      Object.assign(agent, statusPatch);
      this.notify({
        type: 'state-changed',
        scope: 'agent',
        sessionId,
        from,
        to: targetState,
        stateVersion: agent.stateVersion
      });
      return { ...agent, _previousState: from };
    });
  }

  updateCycleTelemetry(delta = {}) {
    const t = this.engine.telemetry;
    t.totalGlory += Number(delta.totalGlory) || 0;
    t.weeklyGlory += Number(delta.weeklyGlory) || 0;
    t.totalGained += Number(delta.totalGained) || 0;
    t.weeklyGained += Number(delta.weeklyGained) || 0;
    t.memberCount = this.agents.size;
    t.fetchedAt = Date.now();
    this.engine.version += 1;
    return { ...t };
  }

  // ---- sessions & challenges --------------------------------------------
  saveChallenge(challenge) {
    this.challenges.set(challenge.challengeId, challenge);
    return challenge;
  }

  getChallenge(challengeId) {
    const rec = this.challenges.get(challengeId);
    if (!rec) return null;
    if (rec.expiresAt <= Date.now()) {
      this.challenges.delete(challengeId);
      return null;
    }
    return rec;
  }

  saveSession(record) {
    this.sessions.set(record.sessionId, record);
    this.tokens.set(record.jwtToken, record.sessionId);
    return record;
  }

  getSessionByToken(token) {
    const sessionId = this.tokens.get(token);
    return sessionId ? this.sessions.get(sessionId) || null : null;
  }

  getSession(sessionId) {
    return this.sessions.get(sessionId) || null;
  }

  revokeSession(sessionId) {
    const rec = this.sessions.get(sessionId);
    if (rec) this.tokens.delete(rec.jwtToken);
    this.sessions.delete(sessionId);
    this.agents.delete(sessionId);
  }
}

module.exports = { MemoryStore, HttpError };
