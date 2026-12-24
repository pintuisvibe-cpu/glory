'use strict';

const config = require('./config');
const { createApp } = require('./app');

const app = createApp();
const server = app.listen(config.port, config.host, () => {
  console.log(`NEXVO Web API listening on http://${config.host}:${config.port}`);
  console.log(`Engine state: ${app.locals.store.engine.state} · signing secret configured: ${Boolean(config.signingSecret)}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}; draining...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
