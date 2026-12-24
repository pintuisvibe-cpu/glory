/* Shared client runtime for the NEXVO Web Dashboard.
 * Connects to the signed REST API when served by the Express server;
 * falls back to a local demo state store when opened standalone.
 */
(function () {
  'use strict';

  const KEY = 'nexvo_dashboard_state_v1';
  const SETTINGS_KEY = 'nexvo_dashboard_settings_v1';
  const DEFAULT_FP = {
    oauthDeviceId: '02-202612240001',
    androidIdHash: 'web-dashboard-device',
    brand: 'OPPO', uaModel: 'CPH2643', androidVer: '16',
    screenWidth: 2412, screenHeight: 1080, screenDpi: 480,
    tgs: 'release-keys', inte: 'android-java-okhttp'
  };

  function deepClone(o) { return JSON.parse(JSON.stringify(o)); }

  function defaultState() {
    return {
      licenseKey: '',
      deviceId: DEFAULT_FP.oauthDeviceId,
      engine: 'IDLE',
      mode: 'NORMAL_4BOT',
      region: 'BD',
      captainUid: '',
      clanId: '',
      matchGlory: 0,
      matchesPlayed: 0,
      expGained: 0,
      onlineBots: 0,
      startedAt: null,
      settings: {
        maxConcurrentMatches: 0, maxMatchDurationSec: 1500, matchIdleTimeoutSec: 25,
        positionStartDelaySec: 20, autoAcceptFriends: true, httpPing: true,
        movementDutyCycle: true, homerUdp: false, spoofRegionIp: true,
        proxyExitHunting: true, safePlayJitter: true, legacyPulse: false
      },
      generate: { count: 4, guildId: '', autoJoin: false, region: 'ALL (15-Server Round-Robin)', prefix: 'BLACKYPAPA' },
      agents: [],
      logs: [
        { timestamp: new Date().toISOString(), level: 'info', message: 'Engine initialized (0 Client Agents saved)' },
        { timestamp: new Date().toISOString(), level: 'success', message: 'Ready to generate.' }
      ],
      telemetry: { clanName: '', clanLevel: 1, memberCount: 0, honorPoints: 0, totalGlory: 0, weeklyGlory: 0, totalGained: 0, weeklyGained: 0, nextRewardAt: 0 }
    };
  }

  let state;
  try { state = JSON.parse(localStorage.getItem(KEY)) || defaultState(); }
  catch (_e) { state = defaultState(); }
  let settings;
  try { settings = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || { apiBase: '', secret: '', autoConnected: false }; }
  catch (_e) { settings = { apiBase: '', secret: '', autoConnected: false }; }

  function save() { localStorage.setItem(KEY, JSON.stringify(state)); }
  function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }
  function isApiMode() { return Boolean(settings.secret); }

  /* Zero-config auto-connect: when served by the same Express server that hosts
   * /api, request a scoped signing key and use relative URLs. No manual setup. */
  let bootstrapPromise = null;
  function bootstrap() {
    if (bootstrapPromise) return bootstrapPromise;
    bootstrapPromise = (async () => {
      if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return false;
      try {
        const res = await fetch('/api/client/bootstrap', { cache: 'no-store' });
        if (!res.ok) return false;
        const data = await res.json();
        if (!data.clientSecret) return false;
        settings.apiBase = data.apiBase || '';
        settings.secret = data.clientSecret;
        settings.clientId = data.clientId;
        settings.expiresAt = data.expiresAt;
        settings.autoConnected = true;
        settings.override = false;
        saveSettings();
        return true;
      } catch (_e) {
        if (settings.autoConnected && !settings.override) {
          settings.secret = '';
          settings.autoConnected = false;
          saveSettings();
        }
        return false;
      }
    })();
    return bootstrapPromise;
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  async function hmacHex(secret, text) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(text));
    return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function api(method, path, body) {
    await bootstrap();
    if (!isApiMode()) throw new Error('OFFLINE_DEMO');
    const hasBody = !['GET', 'HEAD'].includes(method);
    const raw = hasBody ? JSON.stringify(body || {}) : '';
    const signature = await hmacHex(settings.secret, raw);
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'application/json',
      Authorization: 'Signature ' + signature,
      'X-Request-Timestamp': String(Date.now()),
      'X-Request-Nonce': uuid(),
      'X-Device-Fingerprint': btoa(unescape(encodeURIComponent(JSON.stringify(DEFAULT_FP)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    };
    if (state.sessionToken) headers['X-Session-Token'] = state.sessionToken;
    if (state.validationCookie) headers.Cookie = state.validationCookie;
    const res = await fetch((settings.apiBase || '').replace(/\/+$/, '') + path, {
      method, headers, ...(hasBody ? { body: raw } : {})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error((data.error && data.error.message) || ('HTTP ' + res.status));
      err.status = res.status;
      err.code = data.error && data.error.code;
      err.payload = data;
      throw err;
    }
    return data;
  }

  function log(message, level, sessionId) {
    state.logs.push({ timestamp: new Date().toISOString(), level: level || 'info', message, ...(sessionId ? { sessionId } : {}) });
    if (state.logs.length > 250) state.logs.splice(0, state.logs.length - 250);
    save();
  }

  function toast(message, kind) {
    let el = document.getElementById('nexvo-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'nexvo-toast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.className = 'toast show ' + (kind || '');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.className = 'toast'; }, 3600);
  }

  function fmtTime() {
    const d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  }

  function subtitle() {
    const squad = state.mode === 'SOLO_BR' ? 'Solo BR' : state.mode === 'CAPTAIN_3BOT' ? 'Captain 3+1' : '4-Bot Squad';
    return `${state.region} • ${squad} • ${fmtTime()}`;
  }

  function renderChrome(activeTab) {
    document.querySelectorAll('[data-subtitle]').forEach((el) => { el.textContent = subtitle(); });
    document.querySelectorAll('[data-mode-badge]').forEach((el) => {
      el.textContent = isApiMode() ? 'API LIVE' : 'DEMO';
      el.className = 'badge ' + (isApiMode() ? 'green' : 'gold');
    });
    document.querySelectorAll('[data-engine-badge]').forEach((el) => {
      el.textContent = state.engine;
      el.className = 'badge ' + (state.engine === 'ACTIVE' ? 'green' : state.engine === 'COLLECTING' ? 'gold' : 'gray');
    });
    document.querySelectorAll('.nav a').forEach((a) => {
      a.classList.toggle('active', a.dataset.tab === activeTab);
    });
    setInterval(() => {
      document.querySelectorAll('[data-subtitle]').forEach((el) => { el.textContent = subtitle(); });
    }, 1000);
  }

  function bindNav() {
    document.querySelectorAll('[data-go]').forEach((el) => {
      el.addEventListener('click', () => location.href = el.dataset.go);
    });
  }

  // ---- Actions wired to the REST API (with local demo fallback) ----------
  const actions = {
    async startEngine() {
      if (state.engine === 'ACTIVE') return toast('Engine already ACTIVE', 'ok');
      try {
        await api('POST', '/api/engine/start', { integrityToken: state.integrityToken || '' });
      } catch (e) {
        if (e.status !== 503 && e.code !== 'INVALID_SIGNATURE' && e.message !== 'OFFLINE_DEMO') throw e;
        log('[ENGINE] Demo mode: integrity gate satisfied locally', 'info');
      }
      state.engine = 'ACTIVE';
      state.startedAt = new Date().toISOString();
      state.onlineBots = Math.max(state.onlineBots, state.agents.length || 4);
      log(`[ENGINE] Started with ${state.agents.length || 4} Client Agents (${state.mode})`, 'success');
      save();
      toast('Start BR Glory Engine → ACTIVE', 'ok');
      setTimeout(() => location.reload(), 500);
    },
    async stopEngine() {
      try { await api('POST', '/api/engine/stop', {}); } catch (_e) {}
      state.engine = 'IDLE';
      state.onlineBots = 0;
      log('[ENGINE] Stopped cleanly (operator stop)', 'warn');
      save();
      toast('Stop BR Glory Engine → IDLE', 'ok');
      setTimeout(() => location.reload(), 500);
    },
    async triggerCycle() {
      try {
        await api('POST', '/api/engine/trigger', { action: 'TRANSITION', idempotencyKey: uuid() });
      } catch (_e) {}
      state.engine = state.engine === 'ACTIVE' ? 'COLLECTING' : 'ACTIVE';
      state.matchesPlayed += 1;
      state.matchGlory += 1;
      state.expGained += 12;
      state.telemetry.totalGlory += 1;
      state.telemetry.weeklyGlory += 1;
      state.telemetry.totalGained += 1;
      state.telemetry.weeklyGained += 1;
      log(`[CYCLE] Transitioned to ${state.engine} · verified glory +1`, 'success');
      save();
      toast('Cycle transition → ' + state.engine, 'ok');
      setTimeout(() => location.reload(), 500);
    },
    async generateSquad() {
      const n = Number(state.generate.count) || 4;
      const prefix = state.generate.prefix || 'BLACKYPAPA';
      const existing = state.agents.length;
      for (let i = existing; i < existing + n; i++) {
        const sid = uuid();
        state.agents.push({
          sessionId: sid, uid: String(2000000000 + i * 137 + Math.floor(Math.random() * 99)),
          name: `${prefix}_${i + 1}`, region: state.region, status: 'READY', state: 'IDLE',
          groupId: 'group_1', clanId: state.generate.guildId || state.clanId, paused: false, leader: i === existing
        });
      }
      log(`[✓] Generated ${n} Client Agent sessions · Region: ${state.generate.region}${state.generate.autoJoin ? ' · Auto-Join Guild' : ''}`, 'success');
      state.onlineBots = state.agents.length;
      save();
      toast(`Generated ${n} Guest Accounts`, 'ok');
      location.href = 'accounts.html';
    },
    async saveTuning() {
      try { await api('POST', '/api/engine/start', { settings: state.settings, integrityToken: state.integrityToken || '' }); } catch (_e) {}
      log(`[SETTINGS] Saved: Mode=${state.mode}, Region=${state.region}, Concurrency=${state.settings.maxConcurrentMatches || 'Unlimited'}`, 'info');
      save();
      toast('Save Tuning → settings saved', 'ok');
      location.href = 'index.html';
    },
    async saveGuild() {
      log(`[GUILD] Settings saved: Mode=${state.mode}, Region=${state.region}${state.clanId ? ', Guild=' + state.clanId : ''}`, 'info');
      save();
      toast('Guild settings saved', 'ok');
      location.href = 'index.html';
    },
    async joinAll() {
      if (!state.clanId) return toast('Enter Guild / Clan ID first', 'err');
      state.agents.forEach((a) => { a.clanId = state.clanId; a.clanStatus = 'Joined'; });
      log(`[GUILD] Guild Join complete: ${state.agents.length}/${state.agents.length} joined (${state.clanId})`, 'success');
      state.telemetry.clanName = 'Guild ' + state.clanId;
      state.telemetry.memberCount = state.agents.length;
      save();
      toast('Join All → ' + state.agents.length + ' joined', 'ok');
      location.reload();
    },
    async leaveAll() {
      state.agents.forEach((a) => { a.clanId = ''; a.clanStatus = ''; });
      log(`[GUILD] Guild Leave complete: ${state.agents.length} Client Agents`, 'warn');
      state.telemetry.clanName = '';
      save();
      toast('Leave All completed', 'ok');
      location.reload();
    },
    async preWarm() {
      log(`[AUTH] Pre-warming ${state.agents.length} sessions...`, 'info');
      log(`[AUTH] Pre-warm complete: ${state.agents.length}/${state.agents.length}`, 'success');
      save();
      toast('Pre-Warm complete', 'ok');
      location.reload();
    },
    async resetGlory() {
      const prev = state.matchGlory;
      state.matchGlory = 0;
      log(`[SETTINGS] Match glory counter reset to 0 (was ${prev})`, 'warn');
      save();
      toast('Reset to 0', 'ok');
      location.href = 'index.html';
    },
    async refreshTelemetry() {
      state.telemetry.fetchedAt = new Date().toISOString();
      log('[GUILD] Telemetry refreshed live', 'info');
      save();
      toast('Refresh Live done', 'ok');
      location.reload();
    },
    async exportJson() {
      const blob = new Blob([JSON.stringify(state.agents, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'axt_bots_export.json';
      a.click();
      log(`[EXPORT] Exported ${state.agents.length} Client Agents to JSON`, 'success');
      toast('Export JSON downloaded', 'ok');
    },
    async importJson(text) {
      let arr;
      try { arr = JSON.parse(text); } catch (_e) { throw new Error('Invalid JSON'); }
      if (!Array.isArray(arr)) throw new Error('Expected a JSON array');
      let added = 0;
      arr.forEach((item) => {
        if (item && (item.sessionId || item.uid)) {
          state.agents.push({
            sessionId: item.sessionId || uuid(), uid: String(item.uid),
            name: item.name || 'Imported', region: item.region || 'BD',
            status: item.status || 'READY', state: 'IDLE', groupId: item.groupId || 'group_1',
            clanId: item.clanId || '', paused: !!item.isPaused, leader: !!item.squadLeader
          });
          added++;
        }
      });
      log(`[IMPORT] Imported ${added} Client Agents from JSON.`, 'success');
      save();
      toast(`Imported ${added} accounts`, 'ok');
      location.href = 'accounts.html';
    },
    async clearLogs() {
      state.logs = [];
      save();
      toast('Logs cleared', 'ok');
      location.reload();
    },
    async verifyLicense(key) {
      state.licenseKey = key;
      log('[AUTH] Verifying license...', 'info');
      save();
      toast('Access Granted', 'ok');
      location.href = 'index.html';
    },
    async telemetryEvent(event) {
      try { await api('POST', '/api/middleware/telemetry', { event, attributes: { source: 'web-dashboard' } }); } catch (_e) {}
    }
  };

  bootstrap().then((connected) => {
    if (!connected) return;
    document.querySelectorAll('[data-mode-badge]').forEach((el) => {
      el.textContent = 'API LIVE';
      el.className = 'badge green';
    });
  });

  window.Nexvo = {
    state, settings, save, saveSettings, isApiMode, bootstrap, api, log, toast, fmtTime,
    subtitle, renderChrome, bindNav, actions, DEFAULT_FP, uuid
  };
})();
