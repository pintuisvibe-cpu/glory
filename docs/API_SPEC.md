# API Endpoint Specification

Base URL: `/api` · Transport: HTTPS/JSON · Auth: `Authorization: Signature <hex-hmac-sha256>` + `X-Request-Timestamp` + `X-Request-Nonce` (see §2).

## 1. Endpoint Table

| Method | URL | Request Body | Response Schema |
| --- | --- | --- | --- |
| `GET` | `/health` | — | `{ status: "ok", uptimeSec: number, engineState: "IDLE"\|"ACTIVE"\|"COLLECTING" }` |
| `GET` | `/api/client/bootstrap` *(unsigned, same-origin auto-connect)* | — | `{ mode: "api", apiBase: "", clientId: uuid, clientSecret: hex, expiresAt: iso8601 }` — scoped HMAC key for browser requests |
| `POST` | `/api/auth/validation-challenge` | `{ deviceFingerprint: DeviceFingerprint }` | `{ challengeId: uuid, validationCookie: "datadome=<token>", expiresAt: iso8601, retryAfterMs: number }` |
| `POST` | `/api/auth/guest-register` | `{ appId: 100067, clientType: 2, password: string(8..64), source: 2, deviceFingerprint: DeviceFingerprint }` | `{ code: 0, data: { uid: string, validationRequired: false } }` — or `403` with `{ code: 403, challengeId, reason: "validation_required" }` |
| `POST` | `/api/auth/token-grant` | `{ clientId: 100067, clientSecret: string, clientType: 2, deviceId: string, password: string, responseType: "token", uid: string }` | `SessionToken` (§3.1) |
| `POST` | `/api/auth/session/refresh` | `{ sessionId: uuid, deviceFingerprintHash: string }` | `SessionToken` |
| `DELETE` | `/api/auth/session` | `{ sessionId: uuid }` | `{ revoked: true, revokedAt: iso8601 }` |
| `GET` | `/api/engine/status` | — | `{ state, version, startedAt, activeWorkers, maxWorkers, mode, region, telemetry: CycleTelemetry, agents: AgentSummary[] }` |
| `POST` | `/api/engine/start` | `{ integrityToken?: string, settings?: Partial<EngineSettings> }` | `{ state: "ACTIVE", version, startedAt, scheduledAgents: number }` |
| `POST` | `/api/engine/stop` | `{ reason?: string }` | `{ state: "IDLE", version, stoppedAt, drainedAgents: number }` |
| `POST` | `/api/engine/trigger` | `{ sessionIds?: string[], action: "TRANSITION"\|"COLLECT", idempotencyKey: uuid }` | `{ accepted: number, transitioned: [{ sessionId, from, to }], skipped: number }` |
| `POST` | `/api/engine/network-event` | `{ event: "NETWORK_AVAILABLE"\|"NETWORK_LOST", atMs: number }` | `{ debounced: boolean, refreshedWorkers: number }` |
| `GET` | `/api/engine/logs` | Query: `limit=50`, `cursor?`, `level?` | `{ entries: [{ timestamp, level, message, sessionId? }], nextCursor?: string }` |
| `GET` | `/api/engine/events` | Query: `sessionId?` (SSE stream) | `event: state-changed` / `event: log-added`, `data: <json>` |
| `GET` | `/api/agents` | Query: `state?`, `groupId?`, `limit?` | `{ agents: ClientAgent[], total: number }` |
| `POST` | `/api/agents` | `{ agent: ClientAgent }` (import/register profile) | `{ created: number, sessionIds: string[] }` |
| `GET` | `/api/agents/:sessionId/farm-status` | — | `FarmStatus` (§3.4) |
| `POST` | `/api/agents/:sessionId/actions/execute` | `{ action: "START_CYCLE"\|"COMPLETE_CYCLE"\|"PAUSE"\|"RESUME"\|"REFRESH_SESSION", idempotencyKey: uuid, payload?: object }` | `{ sessionId, from, to, stateVersion, result: object, completedAt: iso8601 }` |
| `POST` | `/api/middleware/integrity-check` | `{ integrityToken: string }` | `{ valid: boolean, checkedAt: iso8601, reason?: string }` |
| `POST` | `/api/middleware/telemetry` | `{ event: "CONNECT"\|"BREAKPOINT_HIT"\|"FIELDS"\|"LOGCAT_ENTRIES"\|"STOP", sessionId?, attributes: object }` | `{ accepted: true, eventId: uuid }` |

### Error Envelope

```json
{ "error": { "code": "INVALID_SIGNATURE"|"VALIDATION_REQUIRED"|"RATE_LIMITED"|"STATE_CONFLICT"|"SESSION_EXPIRED"|"INTEGRITY_FAILED", "message": "...", "retryAfterSec": 0, "requestId": "..." } }
```

Status codes: `400` schema/parameter error, `401` missing/invalid signature or token, `403` validation challenge required, `409` state version conflict or duplicate idempotency key, `429` rate limited (`Retry-After` header), `503` integrity gate / dependency unavailable.

---

## 2. Request Lifecycle (Middleware Chain)

```
Client Agent
  → 1. tls + correlationId
  → 2. rateLimit (per fingerprint hash; 429 → Retry-After = 15 * 2^min(retries,4) * 2 s)
  → 3. verifyRequestSignature (HMAC-SHA256 over raw body; timestamp ±300 s; nonce cache)
  → 4. validateDeviceFingerprint (schema + hash binding to session)
  → 5. validationCookieGate (datadome= cookie ↔ fingerprint; 403 → challenge)
  → 6. sessionResolver (resolve Bearer/jwt_token from Authorization or session header)
  → 7. integrityGate (engine start / sensitive actions only)
  → 8. route handler + per-session async lock + stateVersion CAS
  → 9. auditEmitter (adrt-equivalent telemetry bus, 250-entry ring buffer)
  → Response
```

---

## 3. Data Models (JSON Schemas)

### 3.1 `SessionToken` (response of `guest:register` → `token:grant`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "SessionToken",
  "type": "object",
  "required": ["sessionId", "jwtToken", "accessToken", "openId", "uid", "deviceId", "expiresAt", "issuedAt"],
  "properties": {
    "sessionId":  { "type": "string", "format": "uuid" },
    "jwtToken":   { "type": "string", "description": "Bearer token for /api/* calls" },
    "accessToken":{ "type": "string" },
    "openId":     { "type": "string" },
    "uid":        { "type": "string", "pattern": "^[0-9]{6,20}$" },
    "deviceId":   { "type": "string", "pattern": "^02-[0-9]{6,24}$" },
    "serverUrl":  { "type": "string", "format": "uri" },
    "functionalAddrs":     { "type": "string", "description": "host:port" },
    "informationalAddrs":  { "type": "string", "description": "host:port" },
    "releaseVersion": { "type": "string", "example": "OB56" },
    "clientVersion":  { "type": "string", "example": "1.135.4" },
    "aesAk":      { "type": "string", "description": "32-char hex session AES key" },
    "ivI":        { "type": "string", "description": "32-char hex initialization vector" },
    "serverTime": { "type": "integer", "format": "int64" },
    "issuedAt":   { "type": "string", "format": "date-time" },
    "expiresAt":  { "type": "string", "format": "date-time" }
  }
}
```

### 3.2 `DeviceFingerprint` (client-generated identity)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "DeviceFingerprint",
  "type": "object",
  "required": ["oauthDeviceId", "androidIdHash", "brand", "uaModel", "androidVer", "screenWidth", "screenHeight", "screenDpi"],
  "properties": {
    "oauthDeviceId":  { "type": "string", "pattern": "^02-[0-9]{6,24}$", "description": "Unique per-agent device identifier (oauth_device_id)" },
    "androidIdHash":  { "type": "string", "description": "Derived identifier from Android settings + per-install secret; hashed server-side" },
    "brand":          { "type": "string", "example": "OPPO" },
    "uaModel":        { "type": "string", "example": "CPH2643" },
    "androidVer":     { "type": "string", "example": "16" },
    "buildFingerprint": { "type": "string", "description": "<brand>/<model>/<model>:<androidVer>/AP3A.240617.008/release:user/release-keys" },
    "screenWidth":    { "type": "integer", "minimum": 320, "example": 2412 },
    "screenHeight":   { "type": "integer", "minimum": 320, "example": 1080 },
    "screenDpi":      { "type": "integer", "minimum": 120, "example": 480 },
    "tgs":            { "type": "string", "const": "release-keys" },
    "inte":           { "type": "string", "const": "android-java-okhttp" },
    "userAgent":      { "type": "string", "example": "GarenaMSDK/4.0.44(CPH2643 ;Android 16;)" }
  }
}
```

`fingerprintHash = SHA256(canonicalJson(DeviceFingerprint))`. All validation cookies, sessions, and signature nonces are bound to this hash; a mismatch yields `403 VALIDATION_REQUIRED`.

### 3.3 `ClientAgent` and `EngineSettings`

```json
{
  "title": "ClientAgent",
  "type": "object",
  "required": ["sessionId", "uid", "state", "stateVersion", "status", "region", "groupId"],
  "properties": {
    "sessionId":   { "type": "string", "format": "uuid" },
    "uid":         { "type": "string" },
    "accountId":   { "type": "string" },
    "name":        { "type": "string" },
    "region":      { "type": "string", "example": "BD" },
    "groupId":     { "type": "string", "example": "group_1" },
    "clanId":      { "type": "string" },
    "clanStatus":  { "type": "string" },
    "state":       { "enum": ["IDLE", "ACTIVE", "COLLECTING"] },
    "status":      { "enum": ["READY", "OFFLINE", "PAUSED", "LOGGING_IN", "ONLINE", "SEARCHING", "IN_TEAM", "IN_MATCH", "LOGIN_RETRY", "BANNED"] },
    "stateVersion":{ "type": "integer", "minimum": 0 },
    "activeMatches": { "type": "integer", "minimum": 0 },
    "matchesPlayed": { "type": "integer", "minimum": 0 },
    "level":       { "type": "integer" },
    "exp":         { "type": "integer" },
    "likes":       { "type": "integer" },
    "lastMatchTime": { "type": "string" },
    "isPaused":    { "type": "boolean" },
    "activated":   { "type": "boolean" },
    "squadLeader": { "type": "boolean" },
    "fingerprintHash": { "type": "string" }
  }
}
```

```json
{
  "title": "EngineSettings",
  "type": "object",
  "properties": {
    "mode": { "enum": ["NORMAL_4BOT", "CAPTAIN_3BOT", "SOLO_BR"], "default": "NORMAL_4BOT" },
    "region": { "type": "string", "default": "BD" },
    "maxConcurrentMatches": { "type": "integer", "minimum": 0, "maximum": 250, "default": 0 },
    "maxMatchDurationSec": { "type": "integer", "minimum": 120, "maximum": 1800, "default": 1500 },
    "matchIdleTimeoutSec": { "type": "integer", "minimum": 10, "maximum": 120, "default": 25 },
    "positionStartDelaySec": { "type": "integer", "minimum": 0, "maximum": 60, "default": 20 },
    "settingsVer": { "type": "integer", "default": 2 },
    "enableHttpPing": { "type": "boolean", "default": true },
    "safePlayMode": { "type": "boolean", "default": true }
  }
}
```

### 3.4 `FarmStatus` (response of `GET /api/agents/:sessionId/farm-status`)

```json
{
  "sessionId": "c6e6f2e2-...",
  "state": "ACTIVE",
  "status": "IN_MATCH",
  "stateVersion": 7,
  "engineState": "ACTIVE",
  "activeMatches": 1,
  "matchesPlayed": 12,
  "glory": { "total": 480, "weekly": 120, "gained": 40, "nextRewardAt": 0 },
  "group": { "groupId": "group_1", "members": 4, "leaderSessionId": "..." },
  "session": { "expiresAt": "...", "valid": true, "validationCookieValid": true },
  "timing": { "startedAt": "...", "lastTransitionAt": "...", "lastCycleAt": "..." },
  "warnings": []
}
```

`CycleTelemetry` mirrors `o.C0040v`: `clanId`, `clanName`, `captainUid`, `level`, `capacity`, `memberCount`, `region`, `honorPoints`, `totalGlory`, `weeklyGlory`, `totalGained`, `weeklyGained`, `nextRewardAt`, `fetchedAt`.

---

## 4. Concurrency Design

| Concern | Implementation |
| --- | --- |
| Simultaneous guest sessions | Stateless request handlers; each `ClientAgent` owns an independent worker lane keyed by `sessionId + fingerprintHash`. Horizontal scaling via shared Redis store. |
| Transition atomicity | Per-session async mutex + `stateVersion` CAS in `store.transition(sessionId, expectedVersion, nextState)`. Conflicting writes return `409 STATE_CONFLICT`. |
| `Collecting` idempotency | `idempotencyKey` stored with TTL 24 h; duplicate `POST /api/engine/trigger` or `COMPLETE_CYCLE` replays the cached result without double-counting telemetry. |
| Worker capacity | Semaphore of `min(maxConcurrentMatches || derivedModeSize, maxWorkers)`; queued triggers receive `202` with queue position when saturated. |
| 403 challenge loop | At most one validation-challenge retry per registration call; server issues `challengeId` bound to fingerprint hash with 300 s TTL. |
| 429 backoff | `Retry-After` = `15 × 2^min(retries,4) × 2` seconds; clients must jitter by ±15 %. |
| Network switch | `POST /api/engine/network-event` is debounced 4000 ms; refreshes leases and reschedules workers whose heartbeat is stale. |
| Cross-replica synchronization | Redis `SET NX PX` session leases + Redlock for `Collecting`; EventEmitter fan-out replaced by Redis Pub/Sub → SSE. |
