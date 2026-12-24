'use strict';

const express = require('express');

module.exports = function createAuthRouter({ sessionService, engineService, store }) {
  const router = express.Router();

  router.post('/validation-challenge', (req, res) => {
    const challenge = sessionService.createValidationChallenge(req.body.deviceFingerprint);
    res.setHeader('Set-Cookie', `${challenge.validationCookie}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=300`);
    res.status(201).json(challenge);
  });

  router.post('/guest-register', (req, res) => {
    const result = sessionService.guestRegister(req.body, { cookie: req.headers.cookie });
    res.status(200).json(result);
  });

  router.post('/token-grant', (req, res) => {
    const result = sessionService.tokenGrant(req.body, { cookie: req.headers.cookie });
    res.status(201).json(result);
  });

  router.post('/session/refresh', (req, res) => {
    const fpHash = req.fingerprintHash || (req.sessionRecord && req.sessionRecord.fingerprintHash);
    const result = sessionService.refreshSession(req.body.sessionId, fpHash);
    res.json({
      sessionId: result.sessionId,
      jwtToken: result.jwtToken,
      accessToken: result.accessToken,
      expiresAt: result.expiresAt,
      issuedAt: result.issuedAt
    });
  });

  router.delete('/session', (req, res) => {
    const sessionId = req.body.sessionId || (req.sessionRecord && req.sessionRecord.sessionId);
    if (!sessionId) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'sessionId is required' } });
    return res.json(sessionService.revokeSession(sessionId));
  });

  return router;
};
