# NEXVO Web API & Web Dashboard (`com.taitan.brglory`)

**Deliverable type:** Software Architecture Translation — Android client to Web API service, plus a multi-page HTML Web Dashboard mirroring the client screens and buttons.

This package translates the deobfuscated Android application structure (`NEXVO.apk`, package `com.taitan.brglory`) into a server-side REST API architecture. Android `Service` classes are modeled as standard background workers / microservices, Android intents as control-plane commands, and client-side HTTP/session helpers as a request-validation middleware layer.

> All terminology below is engineering terminology: **Automation Service**, **Client Agent**, **Background Worker**, **Session Management**, **Request Lifecycle**, **State Synchronization**.

---

## 1. Technical Analysis Summary

### 1.1 Android-to-Web Mapping

| Android component (source) | Server-side equivalent | Responsibility |
| --- | --- | --- |
| `com.taitan.brglory.service.BotForegroundService` | `AutomationEngineService` + worker supervisor | Lifecycle owner (`ACTION_START` / `ACTION_STOP`), foreground notification ↔ status broadcast, power/wifi lock ↔ lease/heartbeat, `NetworkCallback` (`o.C0038t`) ↔ connectivity event handler with 4 s debounce and socket refresh |
| `o.r` (singleton engine state holder) | `EngineStateStore` | Holds config (`o.C0039u`), active Client Agent list (`C0024h`), event log ring buffer (250 entries), observer list (`CopyOnWriteArrayList`), atomic running flags |
| `o.z0` (per-agent worker thread) | `AgentWorker` (bounded async task per session) | Drives one session through its state transitions; isolated failure domain; emits telemetry |
| `o.C0024h` (agent profile JSON) | `ClientAgent` model | Session token, device fingerprint, endpoint routing, telemetry counters, status |
| `o.C0039u` (`bot_settings.json`) | `EngineSettings` model | Mode, region, squad size, concurrency caps, timeouts, feature flags |
| `o.C0040v` (guild telemetry) | `CycleTelemetry` model | Aggregated cycle counters (total / periodic glory, gains, next reward timestamp) |
| `o.P` + `o.L` (registration & token helpers) | `SessionService` | `guest:register` flow, validation challenge exchange, `token:grant` exchange, HMAC signature generation |
| `com.byp.dts` utilities (`C0001.m721`, `MainActivity`) | `CryptoSigner` + `DeviceFingerprintBuilder` | HMAC-SHA256 request signing, device identifier construction |
| `adrt.C0000`, `adrt.ADRTSender`, `adrt.ADRTLogCatReader` | `MiddlewareValidationLayer` + audit bus | Request validation, integrity gate, structured telemetry / log ingestion |
| `com.taitan.brglory.protocol.NativeBridge` | `IntegrityGateway` | Native library load check (`o(Context)`) mirrored as a server-side integrity precondition before engine start |

### 1.2 Control Plane and Data Plane

- **Control plane:** `POST /api/engine/start`, `POST /api/engine/stop`, `POST /api/engine/trigger`, `GET /api/engine/status` map to the Android `ACTION_START`/`ACTION_STOP` intents and notification state. Status polling (source throttled at 2500 ms in `BotForegroundService.updateNotification`) becomes a cached `GET` response with ETag.
- **Data plane:** `POST /api/auth/guest-register`, `POST /api/auth/token-grant`, `GET /api/agents/:sessionId/farm-status`, `POST /api/agents/:sessionId/actions/execute` map to the session bootstrap and per-agent worker operations.
- **Observability plane:** `POST /api/middleware/telemetry`, `POST /api/middleware/integrity-check`, `GET /api/engine/logs` mirror the `adrt` broadcast bus and the 250-entry ring buffer in `o.r.a()`.

### 1.3 State Machine: Idle → Active → Collecting

The canonical REST state machine is a projection of the client's status strings (`READY`, `OFFLINE`, `PAUSED`, `LOGGING_IN`, `ONLINE`, `SEARCHING`, `IN_TEAM`, `IN_MATCH`, `LOGIN_RETRY`, `BANNED`) onto three coarse phases:

```
                  POST /api/engine/start (or /api/engine/trigger)
  ┌──────┐ ───────────────────────────────────────────────────────► ┌────────┐
  │ IDLE │ ◄────────────────── stop / terminal error ─────────────── │ ACTIVE │
  └──────┘                                                           └───┬────┘
     ▲                                                                   │ cycle completion /
     │ sync + idle timeout (o.C0039u: match_idle_timeout_sec = 25 s)      │ post-cycle verification
     │                                                                   ▼
     └────────────────────────────────────────────────────────── ┌────────────┐
                                                                 │ COLLECTING │
                                                                 └────────────┘
```

| Canonical state | Source status projection | Entry guards | Exit condition |
| --- | --- | --- | --- |
| `IDLE` | `READY`, `OFFLINE`, `PAUSED` | Engine stopped, no active lease, or agent paused | Valid session + integrity check + engine start |
| `ACTIVE` | `LOGGING_IN`, `ONLINE`, `SEARCHING`, `IN_TEAM`, `IN_MATCH` | Session token non-expired; worker slot acquired; network lease held | Cycle-complete signal or 2× search timeout / 3× instant disconnect → token refresh |
| `COLLECTING` | post-cycle verification & telemetry aggregation (`o.RunnableC0034o`, `o.C0040v`) | Cycle completion event; idempotency key not yet committed | Atomic telemetry commit (`glory.json` equivalent) → `IDLE`, or retry with backoff |

Guards are enforced with an optimistic version counter (`stateVersion`) on every mutating request, so concurrent triggers cannot double-transition a session.

### 1.4 Authentication & Session Handling

**Request signing (`com.byp.dts` / `o.AbstractC0043y`):** Every upstream JSON request is signed with `Authorization: Signature <HMAC-SHA256(body)>` (native HMAC wrapper `AbstractC0043y.d` via `NativeBridge.k`), accompanied by `Connection: Keep-Alive`, `Accept: application/json`, `Accept-Encoding: gzip`, `Content-Type: application/json; charset=utf-8`, `Host`, and a synthetic `User-Agent: GarenaMSDK/4.0.44(...)` built by `o.L.w`. The server-side `auth` middleware reproduces this as a verifiable signature header plus a nonce/timestamp replay window.

**Validation cookie (`DataDookie` / `datadome=`):** On HTTP 403 the client builds a form-encoded device-validation request (`api-sdk.datadome.co`) carrying `cid=&ddv=1.13.9&ddvc=4.0.42&ddk=`, `request=`, OS/build fields, screen geometry, `events=[{"id":1,"message":"response validation","source":"sdk","date":<ms>}]`, and a device fingerprint string (`fgp=`), then reads `cookie` from the JSON response, normalizes it to `datadome=<token>`, and replays the original request with `Cookie: datadome=<token>`. HTTP 429 is handled with exponential backoff `15 × 2^min(retries,4) × 2` seconds (`o.P.l`). In the Web API this is modeled as a **ValidationChallenge** resource: `POST /api/auth/validation-challenge` issues a signed cookie bound to the device fingerprint, stored in `HttpOnly; Secure; SameSite=Strict` cookie / `X-Validation-Token`, and enforced by middleware before `guest:register`.

**`guest:register` → `token:grant` lifecycle:**
1. Client generates a unique **Device Fingerprint**: `oauth_device_id` of the form `02-<digits>`, Android settings identifier combined with a per-installation secret (`"PUBG-" + … + "-" + android_id + "-" + <secret>` in `com.byp.dts.MainActivity`), plus `brand`, `ua_model`, `android_ver`, `screen_width`, `screen_height`, `screen_dpi`, and build fingerprint `<brand>/<model>/<model>:<android_ver>/AP3A.240617.008/release:user/release-keys`.
2. `POST /api/auth/guest-register` with `{"app_id":100067,"client_type":2,"password":"<generated>","source":2}` and the signed headers. On 403, exchange a validation challenge and retry once.
3. Response `{"code":0,"data":{"uid":"<numeric>"}}` yields the `uid`.
4. `POST /api/auth/token-grant` with `{"client_id":100067,"client_secret":"…","client_type":2,"device_id":"<oauth_device_id>","password":"…","response_type":"token","uid":<uid>}` returns a JWT-like session token bundle: `jwt_token`, `access_token`, `open_id`, `server_url`, `functional_addrs`, `informational_addrs`, `release_version`, `client_version`, `aes_ak`, `iv_i`, `server_time`, `exp`. The `ClientAgent` record (`o.C0024h.c(JSONObject)`) is persisted server-side as the authoritative session state.

**`adrt` as middleware authentication/validation layer:** `adrt.ADRTSender` emits structured lifecycle events (`com.adrt.CONNECT`, `BREAKPOINT_HIT`, `FIELDS`, `LOGCAT_ENTRIES`, `STOP`), while `adrt.C0000` aggregates the platform, HTTP, and cryptographic helpers and `NativeBridge.o(Context)` performs the integrity gate before `o.r.s()` starts the engine. Translated to a web service, this becomes `MiddlewareValidationLayer`: (a) HMAC signature verification and replay protection; (b) fingerprint ↔ cookie ↔ token binding checks; (c) integrity precondition on engine start; (d) structured audit-event ingestion used by the validation pipeline to decide whether to allow, challenge (403 + challenge), or back off (429) a request. It is a cross-cutting middleware, not a business endpoint.

### 1.5 Concurrency & State Synchronization

- **Session isolation:** one `AgentWorker` per `(sessionId, deviceFingerprint)`; a per-key async mutex serializes state transitions (`Idle → Active → Collecting`) while allowing independent sessions to run in parallel (`r.o()` spawns one `z0` thread per agent).
- **Bounded parallelism:** `EngineSettings.maxConcurrentMatches` (0–250; defaults derived from mode `NORMAL_4BOT` = 4, `CAPTAIN_3BOT` = 3, `SOLO_BR` = 1) caps simultaneously `ACTIVE` workers via a semaphore/token bucket.
- **Multi-instance coordination:** replace the in-memory store with Redis; use TTL session leases (`SET NX PX`), a Lua compare-and-swap for `stateVersion`, and a distributed lock (Redlock) for `Collecting` commits. This prevents duplicate collection on retry or on multiple API replicas.
- **Rate limiting & backoff:** per-fingerprint token bucket on `guest:register` (the client uses a 400 ms cooldown + jitter on 403) and server-directed `Retry-After` on 429 computed as `15 × 2^min(retries,4) × 2` seconds.
- **State synchronization:** `CopyOnWriteArrayList` observer notification (`o.r.p()`) → in-process EventEmitter + optional SSE `GET /api/engine/events`; ring-buffered logs (250 entries) become paginated `GET /api/engine/logs`; connectivity-change socket refresh (4 s debounce in `o.C0038t`) becomes a `POST /api/engine/network-event` that invalidates stale leases and reschedules affected workers.

---

## 2. Package Contents

| Path | Description |
| --- | --- |
| `README.md` | Technical Analysis Summary (this document) |
| `docs/API_SPEC.md` | Full endpoint table, JSON schemas, concurrency strategy, request lifecycle |
| `docs/PROJECT_STRUCTURE.md` | Recommended server folder hierarchy and deployment notes |
| `web/*.html` | One HTML page per APK screen (Home, Login, Accounts, Guild, Logs, Tune, Generate Squad, Glory Info, Import JSON, Reset Counter, Support, Announcement, API Connection) |
| `web/assets/style.css`, `web/assets/app.js` | Shared theme, signed API client, local Demo fallback |
| `DEPLOY.md` | Local / Render / Railway / VPS / Docker deployment guide |
| `render.yaml`, `railway.json`, `Procfile`, `Dockerfile`, `docker-compose.yml` | Ready-to-use deployment configs |
| `package.json`, `.env.example` | Runnable Node.js/Express scaffold |
| `src/**` | Working Express implementation of `guest:register`, `farm-status`, engine state machine, auth middleware |
| `tests/smoke.test.js` | Dependency-free smoke test of the core lifecycle |
| `tests/http.test.js` | End-to-end HTTP test of the Express routes and signing middleware |
| `src/clients/signingClient.js` | Reference Client Agent request signer |

## 3. Quick Start

```bash
npm install
cp .env.example .env
npm start
# Health: GET http://localhost:3000/health
# Smoke test: node tests/smoke.test.js
```

Open `http://localhost:3000/` (or the Render/Railway URL) — the Dashboard auto-connects to its own `/api/*` backend with zero manual configuration.

See `docs/API_SPEC.md` for endpoint contracts and `docs/PROJECT_STRUCTURE.md` for the recommended production layout.
