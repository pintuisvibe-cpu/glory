'use strict';

const express = require('express');
const { HttpError } = require('../store/memoryStore');

module.exports = function createMiddlewareRouter({ middlewareLayer }) {
  const router = express.Router();

  router.post('/integrity-check', (req, res) => {
    const valid = middlewareLayer.verifyIntegrity(req.body.integrityToken);
    res.status(valid ? 200 : 403).json({
      valid,
      checkedAt: new Date().toISOString(),
      ...(valid ? {} : { reason: 'INTEGRITY_FAILED' })
    });
  });

  router.post('/telemetry', (req, res, next) => {
    const allowed = ['CONNECT', 'BREAKPOINT_HIT', 'FIELDS', 'LOGCAT_ENTRIES', 'STOP'];
    if (!allowed.includes(req.body.event)) {
      return next(new HttpError(400, 'INVALID_REQUEST', `event must be one of ${allowed.join(', ')}`));
    }
    const entry = middlewareLayer.emit(req.body.event, req.body.sessionId || null, req.body.attributes || {});
    return res.status(202).json({ accepted: true, eventId: entry.timestamp + ':' + entry.message });
  });

  return router;
};
