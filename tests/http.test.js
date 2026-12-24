'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { createApp } = require('../src/app');
const { MemoryStore } = require('../src/store/memoryStore');
const { MiddlewareValidationLayer } = require('../src/services/middlewareLayer');
const { SigningClient } = require('../src/clients/signingClient');

async function main() {
  const secret = 'test-secret';
  const store = new MemoryStore();
  const app = createApp({ store, middlewareLayer: new MiddlewareValidationLayer(store, secret) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const deviceFingerprint = {
    oauthDeviceId: '02-987654321098',
    androidIdHash: 'f0e1d2c3b4a5',
    brand: 'OPPO',
    uaModel: 'CPH2643',
    androidVer: '16',
    screenWidth: 2412,
    screenHeight: 1080,
    screenDpi: 480
  };

  try {
    const health = await fetch(`${baseUrl}/health`);
    assert.strictEqual(health.status, 200);
    assert.strictEqual((await health.json()).engineState, 'IDLE');

    const client = new SigningClient({ baseUrl, secret, deviceFingerprint });

    const noSig = await fetch(`${baseUrl}/api/engine/status`);
    assert.strictEqual(noSig.status, 401, 'unsigned request must be rejected');

    // Zero-config same-origin bootstrap issues a scoped signing key
    const boot = await (await fetch(`${baseUrl}/api/client/bootstrap`)).json();
    assert.strictEqual(boot.mode, 'api');
    assert.strictEqual(boot.apiBase, '');
    const bootSig = crypto.createHmac('sha256', boot.clientSecret).update('').digest('hex');
    const bootRes = await fetch(`${baseUrl}/api/engine/status`, {
      headers: {
        Authorization: `Signature ${bootSig}`,
        'X-Request-Timestamp': String(Date.now()),
        'X-Request-Nonce': crypto.randomUUID()
      }
    });
    assert.strictEqual(bootRes.status, 200, 'bootstrap key must authenticate relative /api calls');

    const body = { appId: 100067, clientType: 2, source: 2, password: 'GuestPass#123', deviceFingerprint };
    const challengeRes = await client.request('POST', '/api/auth/guest-register', body);
    assert.strictEqual(challengeRes.status, 403);
    assert.strictEqual(challengeRes.payload.error.code, 'VALIDATION_REQUIRED');

    const challenge = await client.request('POST', '/api/auth/validation-challenge', { deviceFingerprint });
    assert.strictEqual(challenge.status, 201);
    client.validationCookie = challenge.payload.validationCookie;

    const register = await client.request('POST', '/api/auth/guest-register', body);
    assert.strictEqual(register.status, 200);
    assert.strictEqual(register.payload.code, 0);

    const grant = await client.request('POST', '/api/auth/token-grant', {
      clientId: 100067, clientSecret: 'secret', clientType: 2,
      deviceId: deviceFingerprint.oauthDeviceId, password: body.password,
      responseType: 'token', uid: register.payload.data.uid, deviceFingerprint
    });
    assert.strictEqual(grant.status, 201);
    client.sessionToken = grant.payload.jwtToken;
    const sessionId = grant.payload.sessionId;

    const started = await client.request('POST', '/api/engine/start', {
      integrityToken: grant.payload.integrityToken
    });
    assert.strictEqual(started.status, 200);
    assert.strictEqual(started.payload.state, 'ACTIVE');

    const key = crypto.randomUUID();
    const trigger = await client.request('POST', '/api/engine/trigger', {
      action: 'TRANSITION', sessionIds: [sessionId], idempotencyKey: key
    });
    assert.strictEqual(trigger.status, 200);
    assert.strictEqual(trigger.payload.transitioned[0].to, 'ACTIVE');

    const action = await client.request('POST', `/api/agents/${sessionId}/actions/execute`, {
      action: 'COMPLETE_CYCLE', idempotencyKey: crypto.randomUUID()
    });
    assert.strictEqual(action.status, 200);
    assert.strictEqual(action.payload.to, 'COLLECTING');

    const farmStatus = await client.request('GET', `/api/agents/${sessionId}/farm-status`);
    assert.strictEqual(farmStatus.status, 200);
    assert.strictEqual(farmStatus.payload.state, 'COLLECTING');
    assert.strictEqual(farmStatus.payload.matchesPlayed, 1);

    const status = await client.request('GET', '/api/engine/status');
    assert.strictEqual(status.status, 200);
    assert.strictEqual(status.payload.telemetry.totalGlory, 1);

    const logs = await client.request('GET', '/api/engine/logs?limit=10');
    assert.strictEqual(logs.status, 200);
    assert.ok(logs.payload.entries.length > 0);

    const telemetry = await client.request('POST', '/api/middleware/telemetry', {
      event: 'CONNECT', sessionId, attributes: { source: 'http-test' }
    });
    assert.strictEqual(telemetry.status, 202);

    console.log('HTTP end-to-end test passed (13 requests).');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
