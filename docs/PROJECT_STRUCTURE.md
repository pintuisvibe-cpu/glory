# Recommended Project Structure

A NestJS-style layered layout is recommended for production. The runnable Express implementation shipped in this package follows the same boundaries.

```
nexvo-web-api/
├── README.md                       # Technical Analysis Summary
├── docs/
│   ├── API_SPEC.md                 # Endpoint table + JSON schemas + concurrency
│   └── PROJECT_STRUCTURE.md        # This file
├── package.json
├── .env.example
├── web/                            # Multi-page Web Dashboard (APK screen parity)
│   ├── index.html                  # Home / Dashboard — main hub, all buttons reachable
│   ├── login.html                  # BLACKY MODS LOGIN
│   ├── accounts.html               # Accounts tab + roster actions
│   ├── guild.html                  # Guild tab (mode, region, automation)
│   ├── logs.html                   # Logs tab (ALL / SUCCESS / WARN / Clear)
│   ├── tune.html                   # Engine Performance Tuning
│   ├── generate.html               # Generate Guest Squad
│   ├── glory.html                  # Guild Glory Telemetry
│   ├── import.html                 # Import Bot JSON
│   ├── reset.html                  # Reset Match Counter
│   ├── support.html                # Community & Support
│   ├── announcement.html           # Announcement / Update / Maintenance
│   ├── settings.html               # API Connection (base URL + signing secret)
│   └── assets/{style.css,app.js}   # Shared theme + signed API client + demo fallback
├── src/
│   ├── index.js                    # Process bootstrap, signal handling
│   ├── app.js                      # Express app factory, middleware chain, route mounting
│   ├── config.js                   # Environment-driven configuration
│   ├── models/
│   │   └── schemas.js              # JSON schema definitions + canonical fingerprint hash
│   ├── middleware/
│   │   ├── auth.js                 # HMAC signature verification, challenge gate, session resolution
│   │   ├── rateLimit.js            # Per-fingerprint token bucket + 429 backoff
│   │   └── errorHandler.js         # Standard error envelope + requestId
│   ├── services/
│   │   ├── sessionService.js       # guest:register, validation-challenge, token-grant, refresh
│   │   ├── engineService.js        # Idle → Active → Collecting state machine + worker supervision
│   │   └── middlewareLayer.js      # adrt-equivalent integrity gate + audit telemetry bus
│   ├── store/
│   │   └── memoryStore.js          # Dev store; swap for RedisStore in production
│   ├── clients/
│   │   └── signingClient.js        # Reference signed-request client
│   └── routes/
│       ├── auth.js                 # /api/auth/*
│       ├── engine.js               # /api/engine/*
│       ├── agents.js               # /api/agents/* including farm-status
│       └── middleware.js           # /api/middleware/*
└── tests/
    └── smoke.test.js               # Lifecycle smoke test (no external deps)
```

## Production NestJS Equivalent

```
src/
├── main.ts
├── app.module.ts
├── common/
│   ├── guards/         # SignatureGuard, ValidationCookieGuard, IntegrityGuard, SessionGuard
│   ├── interceptors/   # AuditInterceptor (adrt bus), LoggingInterceptor, TransformInterceptor
│   ├── filters/        # AllExceptionsFilter
│   └── decorators/     # @CurrentSession(), @FingerprintHash()
├── modules/
│   ├── auth/           # AuthController, SessionService, ChallengeService, TokenService
│   ├── engine/         # EngineController, AutomationEngineService, StateMachine, WorkerPool
│   ├── agents/         # AgentsController, AgentService, FarmStatusService
│   ├── telemetry/      # TelemetryController, EventBus (SSE), LogRingBuffer
│   └── store/          # RedisStore, LeaseService, DistributedLockService
└── config/             # configuration.ts, validation.schema.ts
```

## Environment Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP listen port |
| `HOST` | `0.0.0.0` | Bind address |
| `SIGNING_SECRET` | `dev-only-change-me` | HMAC-SHA256 key for `Signature` verification |
| `SESSION_TTL_SEC` | `3600` | Session token lifetime |
| `CHALLENGE_TTL_SEC` | `300` | Validation cookie lifetime |
| `RATE_LIMIT_PER_MIN` | `60` | Per-fingerprint request budget |
| `MAX_WORKERS` | `250` | Upper bound on concurrent `ACTIVE` workers |
| `LOG_RING_SIZE` | `250` | Ring buffer capacity (mirrors `o.r.a()`) |
| `REDIS_URL` | *(unset)* | When set, use distributed store and locks |

## Deployment Notes

1. Terminate TLS at the ingress; the `datadome=` validation cookie is `HttpOnly; Secure; SameSite=Strict`.
2. Run the stateless API behind a load balancer; set `REDIS_URL` so session leases, idempotency keys, and `stateVersion` CAS are shared across replicas.
3. Keep the HMAC signing key in a secret manager; rotate with a dual-key grace window.
4. Expose `/api/engine/events` over SSE with keep-alive pings; cap concurrent streams per session.
5. Replace the in-memory `MemoryStore` with `RedisStore` before horizontal scaling. Interface: `createSession`, `getSession`, `upsertAgent`, `getAgent`, `listAgents`, `transition`, `saveChallenge`, `getChallenge`, `appendLog`, `listLogs`, `addObserver`, `removeObserver`, `notify`.
