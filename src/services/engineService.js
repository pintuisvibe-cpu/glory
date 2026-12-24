'use strict';

const config = require('../config');
const { HttpError } = require('../store/memoryStore');
const { ACTIONS, derivedConcurrency, isTransitionAllowed } = require('../models/schemas');

const STATUS_BY_STATE = Object.freeze({
  IDLE: 'READY',
  ACTIVE: 'IN_MATCH',
  COLLECTING: 'ONLINE'
});

/**
 * AutomationEngineService: supervisor for Idle -> Active -> Collecting cycles.
 * Mirrors com.taitan.brglory.service.BotForegroundService + o.r + o.z0.
 */
class EngineService {
  constructor(store, middlewareLayer) {
    this.store = store;
    this.middleware = middlewareLayer;
    this.networkEventAt = 0;
  }

  status() {
    const engine = this.store.getEngine();
    return {
      state: engine.state,
      version: engine.version,
      startedAt: engine.startedAt,
      activeWorkers: engine.activeWorkers,
      maxWorkers: engine.maxWorkers,
      mode: engine.settings.mode,
      region: engine.settings.region,
      telemetry: engine.telemetry,
      agents: engine.agents.map((a) => ({
        sessionId: a.sessionId, state: a.state, status: a.status,
        stateVersion: a.stateVersion, region: a.region, groupId: a.groupId
      }))
    };
  }

  async start(body = {}) {
    if (!this.middleware.verifyIntegrity(body.integrityToken)) {
      this.middleware.emit('STOP', null, { reason: 'integrity_failed' });
      throw new HttpError(503, 'INTEGRITY_FAILED', 'Integrity check failed. Engine blocked.');
    }
    if (body.settings) this.store.updateSettings(body.settings);
    return this.store.withLock('engine:lifecycle', () => {
      if (this.store.engine.state !== 'IDLE') {
        return { state: this.store.engine.state, version: this.store.engine.version, alreadyRunning: true };
      }
      const engine = this.store.setEngineState('ACTIVE');
      const count = this.store.agents.size;
      this.store.appendLog(`[ENGINE] Started with ${count} Client Agents (${engine.settings.mode})`, 'success');
      return {
        state: engine.state,
        version: engine.version,
        startedAt: engine.startedAt,
        scheduledAgents: count
      };
    });
  }

  async stop(body = {}) {
    return this.store.withLock('engine:lifecycle', () => {
      let drained = 0;
      for (const agent of this.store.agents.values()) {
        if (agent.state !== 'IDLE') {
          agent.state = 'IDLE';
          agent.status = agent.isPaused ? 'PAUSED' : 'OFFLINE';
          agent.stateVersion += 1;
          drained += 1;
        }
      }
      const wasRunning = this.store.engine.state !== 'IDLE';
      const engine = wasRunning ? this.store.setEngineState('IDLE') : this.store.getEngine();
      this.store.appendLog(`[ENGINE] Stopped cleanly (${body.reason || 'operator stop'})`, 'warn');
      return {
        state: engine.state,
        version: engine.version,
        stoppedAt: new Date().toISOString(),
        drainedAgents: drained
      };
    });
  }

  async trigger(body = {}) {
    if (!body.idempotencyKey) {
      throw new HttpError(400, 'INVALID_REQUEST', 'idempotencyKey is required');
    }
    const cached = this.store.getIdempotentResult(body.idempotencyKey);
    if (cached) return cached;

    const action = body.action || 'TRANSITION';
    const sessionIds = Array.isArray(body.sessionIds) && body.sessionIds.length
      ? body.sessionIds
      : [...this.store.agents.keys()];

    const transitioned = [];
    let skipped = 0;
    const maxWorkers = derivedConcurrency(this.store.engine.settings);

    for (const sessionId of sessionIds) {
      const agent = this.store.getAgent(sessionId);
      if (!agent || agent.isPaused || agent.status === 'BANNED') { skipped += 1; continue; }
      const nextState = action === 'COLLECT' ? 'COLLECTING'
        : action === 'TRANSITION' ? (agent.state === 'ACTIVE' ? 'COLLECTING' : agent.state === 'COLLECTING' ? 'IDLE' : 'ACTIVE')
          : agent.state;
      if (!isTransitionAllowed(agent.state, nextState)) { skipped += 1; continue; }
      if (nextState === 'ACTIVE' && this.store.countActiveWorkers() >= maxWorkers) { skipped += 1; continue; }
      try {
        const updated = await this.store.transitionAgent(sessionId, nextState, {
          expectedVersion: agent.stateVersion,
          statusPatch: { status: STATUS_BY_STATE[nextState] },
          engineRunning: this.store.engine.state !== 'IDLE'
        });
        transitioned.push({ sessionId, from: updated._previousState, to: updated.state });
      } catch (err) {
        if (err instanceof HttpError && err.code === 'STATE_CONFLICT') { skipped += 1; continue; }
        throw err;
      }
    }

    if (transitioned.some((t) => t.to === 'COLLECTING')) {
      this.store.updateCycleTelemetry({ totalGlory: 0, weeklyGlory: 0, totalGained: 0, weeklyGained: 0 });
    }

    const result = { accepted: transitioned.length, transitioned, skipped };
    this.store.setIdempotentResult(body.idempotencyKey, result);
    return result;
  }

  async executeAgentAction(sessionId, body = {}) {
    if (!ACTIONS.includes(body.action)) {
      throw new HttpError(400, 'INVALID_REQUEST', `action must be one of ${ACTIONS.join(', ')}`);
    }
    const cached = this.store.getIdempotentResult(body.idempotencyKey);
    if (cached) return cached;

    const session = this.store.getSession(sessionId);
    if (!session || session.revoked || session.expiresAtMs <= Date.now()) {
      throw new HttpError(401, 'SESSION_EXPIRED', 'Session is missing or expired');
    }
    const agent = this.store.getAgent(sessionId);
    if (!agent) throw new HttpError(404, 'SESSION_NOT_FOUND', `Unknown sessionId ${sessionId}`);

    let from = agent.state;
    let to = agent.state;
    let result = {};
    const statusPatch = {};

    switch (body.action) {
      case 'START_CYCLE':
        to = 'ACTIVE';
        statusPatch.status = 'ONLINE';
        statusPatch.activeMatches = (agent.activeMatches || 0) + 1;
        break;
      case 'COMPLETE_CYCLE':
        to = 'COLLECTING';
        statusPatch.status = 'ONLINE';
        statusPatch.matchesPlayed = (agent.matchesPlayed || 0) + 1;
        statusPatch.activeMatches = Math.max(0, (agent.activeMatches || 1) - 1);
        result = { gloryDelta: 1, verified: true };
        break;
      case 'PAUSE':
        to = 'IDLE';
        statusPatch.status = 'PAUSED';
        statusPatch.isPaused = true;
        break;
      case 'RESUME':
        to = 'ACTIVE';
        statusPatch.status = 'READY';
        statusPatch.isPaused = false;
        break;
      case 'REFRESH_SESSION':
        to = agent.state;
        result = { refreshed: true, note: 'Use POST /api/auth/session/refresh to rotate the session token' };
        break;
      default:
        break;
    }

    let updated;
    if (to !== from) {
      updated = await this.store.transitionAgent(sessionId, to, {
        expectedVersion: agent.stateVersion,
        statusPatch,
        engineRunning: this.store.engine.state !== 'IDLE'
      });
      from = updated._previousState;
    } else {
      Object.assign(agent, statusPatch);
      agent.stateVersion += 1;
      updated = { ...agent };
    }

    if (body.action === 'COMPLETE_CYCLE') {
      this.store.updateCycleTelemetry({
        totalGlory: 1, weeklyGlory: 1, totalGained: 1, weeklyGained: 1
      });
      this.store.appendLog(`[CYCLE] Collected telemetry for ${sessionId}`, 'success', sessionId);
    } else if (body.action === 'REFRESH_SESSION') {
      this.store.appendLog(`[AUTH] Refreshed session ${sessionId}`, 'info', sessionId);
    }

    const payload = {
      sessionId,
      from,
      to: updated.state,
      stateVersion: updated.stateVersion,
      result,
      completedAt: new Date().toISOString()
    };
    this.store.setIdempotentResult(body.idempotencyKey, payload);
    return payload;
  }

  farmStatus(sessionId) {
    const agent = this.store.getAgent(sessionId);
    if (!agent) throw new HttpError(404, 'SESSION_NOT_FOUND', `Unknown sessionId ${sessionId}`);
    const session = this.store.getSession(sessionId);
    const engine = this.store.getEngine();
    const warnings = [];
    if (engine.state === 'IDLE') warnings.push('Automation Engine is IDLE');
    if (!session || session.revoked || session.expiresAtMs <= Date.now()) warnings.push('Session expired');
    if (agent.isPaused) warnings.push('Client Agent is paused');
    const telemetry = engine.telemetry;
    return {
      sessionId,
      state: agent.state,
      status: agent.status,
      stateVersion: agent.stateVersion,
      engineState: engine.state,
      activeMatches: agent.activeMatches,
      matchesPlayed: agent.matchesPlayed,
      glory: {
        total: telemetry.totalGlory,
        weekly: telemetry.weeklyGlory,
        gained: telemetry.totalGained,
        nextRewardAt: telemetry.nextRewardAt
      },
      group: {
        groupId: agent.groupId,
        members: this.store.listAgents({ groupId: agent.groupId }).total,
        leaderSessionId: agent.squadLeader ? sessionId : null
      },
      session: {
        expiresAt: session ? session.expiresAt : null,
        valid: Boolean(session && !session.revoked && session.expiresAtMs > Date.now()),
        validationCookieValid: Boolean(session && this.middleware.verifyIntegrity(session.integrityToken))
      },
      timing: {
        startedAt: engine.startedAt,
        lastTransitionAt: new Date().toISOString(),
        lastCycleAt: agent.lastMatchTime
      },
      warnings
    };
  }

  handleNetworkEvent(body = {}) {
    const now = Date.now();
    if (now - this.networkEventAt < config.networkDebounceMs) {
      return { debounced: true, refreshedWorkers: 0 };
    }
    this.networkEventAt = now;
    let refreshed = 0;
    if (body.event === 'NETWORK_AVAILABLE') {
      for (const agent of this.store.agents.values()) {
        if (agent.state === 'ACTIVE') refreshed += 1;
      }
      this.store.appendLog(`[NET] Network available — refreshed ${refreshed} workers`, 'warn');
    } else {
      this.store.appendLog('[NET] Network lost — leases held until timeout', 'warn');
    }
    return { debounced: false, refreshedWorkers: refreshed };
  }
}

module.exports = { EngineService };
