'use strict';

const { HttpError } = require('../store/memoryStore');

function notFound(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.path} does not exist`,
      requestId: req.requestId
    }
  });
}

function errorHandler(err, req, res, _next) {
  const httpError = err instanceof HttpError ? err : null;
  const status = httpError ? httpError.status : 500;
  const code = httpError ? httpError.code : 'INTERNAL_ERROR';
  const message = status === 500 ? 'Internal server error' : err.message;
  if (httpError && httpError.extra && httpError.extra.retryAfterMs) {
    res.setHeader('Retry-After', String(Math.ceil(httpError.extra.retryAfterMs / 1000)));
  }
  if (status >= 500) console.error(`[${req.requestId}]`, err);
  res.status(status).json({
    error: {
      code,
      message,
      ...(httpError ? httpError.extra : {}),
      requestId: req.requestId
    }
  });
}

module.exports = { notFound, errorHandler };
