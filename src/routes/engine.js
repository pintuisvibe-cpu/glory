'use strict';

const express = require('express');

module.exports = function createEngineRouter({ engineService, store }) {
  const router = express.Router();

  router.get('/status', (req, res) => {
    res.json(engineService.status());
  });

  router.post('/start', async (req, res, next) => {
    try {
      res.json(await engineService.start(req.body || {}));
    } catch (err) { next(err); }
  });

  router.post('/stop', async (req, res, next) => {
    try {
      res.json(await engineService.stop(req.body || {}));
    } catch (err) { next(err); }
  });

  router.post('/trigger', async (req, res, next) => {
    try {
      res.json(await engineService.trigger(req.body || {}));
    } catch (err) { next(err); }
  });

  router.post('/network-event', (req, res) => {
    res.json(engineService.handleNetworkEvent(req.body || {}));
  });

  router.get('/logs', (req, res) => {
    res.json(store.listLogs({
      limit: req.query.limit,
      cursor: req.query.cursor,
      level: req.query.level
    }));
  });

  router.get('/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`event: connected\ndata: ${JSON.stringify({ requestId: req.requestId })}\n\n`);
    const unsubscribe = store.addObserver((event) => {
      if (req.query.sessionId && event.sessionId && event.sessionId !== req.query.sessionId) return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    });
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 15000);
    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  return router;
};
