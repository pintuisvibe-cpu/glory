'use strict';

const crypto = require('crypto');

/**
 * Reference Client Agent request signer reproducing the header contract:
 *   Authorization: Signature <HMAC-SHA256(rawBody, secret)>
 *   X-Request-Timestamp: <unix ms>
 *   X-Request-Nonce: <unique>
 *   X-Device-Fingerprint: <base64url(canonical DeviceFingerprint JSON)>
 *   Cookie: datadome=<token> (after validation challenge)
 */
class SigningClient {
  constructor({ baseUrl, secret, deviceFingerprint, validationCookie = '', sessionToken = '' }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.secret = secret;
    this.deviceFingerprint = deviceFingerprint;
    this.validationCookie = validationCookie;
    this.sessionToken = sessionToken;
  }

  async request(method, path, body = {}) {
    const hasBody = !['GET', 'HEAD'].includes(method.toUpperCase());
    const raw = hasBody ? JSON.stringify(body) : '';
    const signature = crypto.createHmac('sha256', this.secret).update(raw).digest('hex');
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'application/json',
      Authorization: `Signature ${signature}`,
      'X-Request-Timestamp': String(Date.now()),
      'X-Request-Nonce': crypto.randomUUID(),
      'X-Device-Fingerprint': Buffer.from(JSON.stringify(this.deviceFingerprint)).toString('base64url')
    };
    if (this.validationCookie) headers.Cookie = this.validationCookie;
    if (this.sessionToken) headers['X-Session-Token'] = this.sessionToken;

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(hasBody ? { body: raw } : {})
    });
    const payload = await response.json();
    return { status: response.status, payload, headers: response.headers };
  }
}

module.exports = { SigningClient };
