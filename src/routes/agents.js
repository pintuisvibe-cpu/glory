'use strict';

const express = require('express');
const { HttpError } = require('../store/memoryStore');

module.exports = function createAgentsRouter({ engineService, store }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    res.json(store.listAgents({
      state: req.query.state,
      groupId: req.query.groupId,
      limit: req.query.limit
    }));
  });

  router.post('/', (req, res, next) => {
    try {
      const payload = Array.isArray(req.body.agents) ? req.body.agents : [req.body.agent || req.body];
      const sessionIds = [];
      for (const item of payload) {
        if (!item || !item.sessionId) {
          return next(new HttpError(400, 'INVALID_REQUEST', 'Each agent requires sessionId'));
        }
        store.upsertAgent(item);
        sessionIds.push(item.sessionId);
      }
      return res.status(201).json({ created: sessionIds.length, sessionIds });
    } catch (err) { return next(err); }
  });

  router.get('/:sessionId/farm-status', (req, res, next) => {
    try {
      res.json(engineService.farmStatus(req.params.sessionId));
    } catch (err) { next(err); }
  });

  router.post('/:sessionId/actions/execute', async (req, res, next) => {
    try {
      res.json(await engineService.executeAgentAction(req.params.sessionId, req.body || {}));
    } catch (err) { next(err); }
  });

  return router;
};
