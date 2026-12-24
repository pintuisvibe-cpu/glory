'use strict';

const assert = require('assert');
const { MemoryStore, HttpError } = require('../src/store/memoryStore');
const { MiddlewareValidationLayer } = require('../src/services/middlewareLayer');
const { SessionService } = require('../src/services/sessionService');
const { EngineService } = require('../src/services/engineService');

async function main() {
  const store = new MemoryStore({ logRingSize: 250 });
  const middleware = new MiddlewareValidationLayer(store, 'test-secret');
  const sessions = new SessionService(store, middleware);
  const engine = new EngineService(store, middleware);

  const deviceFingerprint = {
    oauthDeviceId: '02-123456789012',
    androidIdHash: 'a1b2c3d4e5f6',
    brand: 'OPPO',
    uaModel: 'CPH2643',
    androidVer: '16',
    screenWidth: 2412,
    screenHeight: 1080,
    screenDpi: 480,
    tgs: 'release-keys',
    inte: 'android-java-okhttp'
  };

  // 1. guest:register requires a validation challenge cookie
  const registerBody = { appId: 100067, clientType: 2, source: 2, password: 'GuestPass#123', deviceFingerprint };
  let blocked = false;
  try { sessions.guestRegister(registerBody, {}); } catch (err) {
    blocked = err instanceof HttpError && err.status === 403 && err.code === 'VALIDATION_REQUIRED';
  }
  assert.strictEqual(blocked, true, 'guest:register must demand a validation challenge');

  const challenge = sessions.createValidationChallenge(deviceFingerprint);
  const headers = { cookie: challenge.validationCookie };
  const registration = sessions.guestRegister(registerBody, headers);
  assert.strictEqual(registration.code, 0);
  assert.ok(/^[0-9]{10}$/.test(registration.data.uid));

  // 2. token:grant returns JWT-like session token bundle + integrity token
  const token = sessions.tokenGrant({
    clientId: 100067,
    clientSecret: 'client-secret',
    clientType: 2,
    deviceId: deviceFingerprint.oauthDeviceId,
    password: registerBody.password,
    responseType: 'token',
    uid: registration.data.uid,
    deviceFingerprint
  }, headers);
  assert.strictEqual(store.engine.state, 'IDLE');
  assert.strictEqual(store.getAgent(token.sessionId).state, 'IDLE');

  // 3. Engine start requires the integrity token
  let integrityBlocked = false;
  try { await engine.start({}); } catch (err) {
    integrityBlocked = err instanceof HttpError && err.status === 503 && err.code === 'INTEGRITY_FAILED';
  }
  assert.strictEqual(integrityBlocked, true, 'start without integrity token must be blocked');
  const started = await engine.start({ integrityToken: token.integrityToken });
  assert.strictEqual(started.state, 'ACTIVE');

  // 4. Idle -> Active -> Collecting via trigger with idempotency
  const key = '11111111-1111-4111-8111-111111111111';
  const first = await engine.trigger({ action: 'TRANSITION', sessionIds: [token.sessionId], idempotencyKey: key });
  assert.strictEqual(first.transitioned[0].from, 'IDLE');
  assert.strictEqual(first.transitioned[0].to, 'ACTIVE');
  const replay = await engine.trigger({ action: 'TRANSITION', sessionIds: [token.sessionId], idempotencyKey: key });
  assert.deepStrictEqual(replay, first, 'idempotency key must replay the cached result');

  const completed = await engine.executeAgentAction(token.sessionId, {
    action: 'COMPLETE_CYCLE', idempotencyKey: '22222222-2222-4222-8222-222222222222'
  });
  assert.strictEqual(completed.from, 'ACTIVE');
  assert.strictEqual(completed.to, 'COLLECTING');
  assert.strictEqual(store.getAgent(token.sessionId).matchesPlayed, 1);
  assert.strictEqual(store.engine.telemetry.totalGlory, 1);

  // 5. farm-status + CAS conflict
  const status = engine.farmStatus(token.sessionId);
  assert.strictEqual(status.state, 'COLLECTING');
  let conflict = false;
  try {
    await store.transitionAgent(token.sessionId, 'IDLE', { expectedVersion: 0 });
  } catch (err) { conflict = err.code === 'STATE_CONFLICT'; }
  assert.strictEqual(conflict, true, 'stale stateVersion must be rejected');

  // 6. Engine stop drains agents back to IDLE
  const stopped = await engine.stop({ reason: 'smoke test' });
  assert.strictEqual(stopped.state, 'IDLE');
  assert.strictEqual(store.getAgent(token.sessionId).state, 'IDLE');
  assert.ok(store.listLogs({ limit: 10 }).entries.length > 0);

  console.log('Smoke test passed: guest:register -> token-grant -> ACTIVE -> COLLECTING -> IDLE');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
