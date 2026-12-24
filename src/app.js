'use strict';

const express = require('express');
const path = require('path');
const config = require('./config');
const { MemoryStore } = require('./store/memoryStore');
const { MiddlewareValidationLayer } = require('./services/middlewareLayer');
const { SessionService } = require('./services/sessionService');
const { EngineService } = require('./services/engineService');
const { requestContext, signatureGuard, requireSession, securityHeaders } = require('./middleware/auth');
const { createRateLimiter } = require('./middleware/rateLimit');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const createAuthRouter = require('./routes/auth');
const createEngineRouter = require('./routes/engine');
const createAgentsRouter = require('./routes/agents');
const createMiddlewareRouter = require('./routes/middleware');

function createApp({ store = new MemoryStore({ logRingSize: config.logRingSize }), middlewareLayer } = {}) {
  const middleware = middlewareLayer || new MiddlewareValidationLayer(store);
  const sessionService = new SessionService(store, middleware);
  const engineService = new EngineService(store, middleware);
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({
    limit: '1mb',
    verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); }
  }));
  app.use(requestContext);
  app.use(securityHeaders);

  // Static Web Dashboard (mirrors the Android client screens/buttons)
  app.use(express.static(path.join(__dirname, '..', 'web')));
  app.get('/', (_req, res) => res.sendFile(path.join(__dirname, '..', 'web', 'index.html')));

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      engineState: store.engine.state
    });
  });

  app.use(createRateLimiter(store));

  // Same-origin zero-configuration bootstrap: the browser receives a scoped,
  // short-lived signing key and uses relative /api/* URLs automatically.
  app.get('/api/client/bootstrap', (_req, res) => {
    const issued = middleware.issueClientKey();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      mode: 'api',
      apiBase: '',
      clientId: issued.clientId,
      clientSecret: issued.clientSecret,
      expiresAt: new Date(issued.expiresAtMs).toISOString(),
      health: '/health'
    });
  });

  app.use(signatureGuard(middleware));

  app.use('/api/auth', createAuthRouter({ sessionService, engineService, store }));
  app.use('/api/engine', createEngineRouter({ engineService, store }));
  app.use('/api/agents', requireSession(store), createAgentsRouter({ engineService, store }));
  app.use('/api/middleware', createMiddlewareRouter({ middlewareLayer: middleware }));

  app.use(notFound);
  app.use(errorHandler);

  app.locals = { store, middleware, sessionService, engineService };
  return app;
}

module.exports = { createApp };
