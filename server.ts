import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const BOT_DIR = path.resolve(__dirname, 'bot');
const ACCOUNTS_FILE = path.join(BOT_DIR, 'accounts.json');
const TOKEN_CACHE_FILE = path.join(BOT_DIR, 'token_cache.json');
const GLORY_FILE = path.join(BOT_DIR, 'glory.json');
const CLAN_STATE_FILE = path.join(BOT_DIR, 'clan_state.json');
const CONFIG_FILE = path.join(BOT_DIR, 'bot_config.json');
const RUNTIME_STATE_FILE = path.join(BOT_DIR, 'runtime_state.json');
const COMMANDS_FILE = path.join(BOT_DIR, 'commands.jsonl');
const RUNNER_SCRIPT = path.join(BOT_DIR, 'runner.py');
const GEN_SCRIPT = path.join(BOT_DIR, 'gen_cli.py');
const REQUIREMENTS_FILE = path.join(BOT_DIR, 'requirements.txt');

interface LogEntry {
  id: number;
  ts: string;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
  source: 'bot' | 'generator' | 'system';
}

interface BotConfig {
  playMode: 'normal' | 'with_me';
  userGameUid: string;
  teamBots: number;
  clanId: string;
  autoJoinClan: boolean;
  genNamePrefix: string;
  defaultRegion: string;
  startMatchInterval: number;
  newMatchDelay: number;
  matchSearchTimeout: number;
  maxConcurrentMatches: number;
  safePlayMode: boolean;
  enableSpeedMovement: boolean;
  enableHttpPing: boolean;
  enableUdpSharding: boolean;
  autoGenerateMissing: boolean;
  discordWebhookUrl?: string;
  discordNotifyGlory?: boolean;
}

const DEFAULT_CONFIG: BotConfig = {
  playMode: 'normal',
  userGameUid: '',
  teamBots: 4,
  clanId: '',
  autoJoinClan: false,
  genNamePrefix: 'CDX_',
  defaultRegion: 'BD',
  startMatchInterval: 0.015,
  newMatchDelay: 0.005,
  matchSearchTimeout: 45,
  maxConcurrentMatches: 0,
  safePlayMode: true,
  enableSpeedMovement: false,
  enableHttpPing: true,
  enableUdpSharding: true,
  autoGenerateMissing: true,
  discordWebhookUrl: '',
  discordNotifyGlory: false,
};

const VALID_REGIONS = new Set([
  'BD', 'IND', 'PK', 'SG', 'ID', 'ME', 'VN', 'TH', 'TW', 'LK', 'BR', 'NA', 'US', 'SAC', 'EUROPE', 'EU', 'CIS', 'RU',
]);

// In-memory state
let logSeq = 1;
const MAX_LOGS = 1000;
let logs: LogEntry[] = [];
const sseClients = new Set<Response>();

let botProcess: ChildProcess | null = null;
let botStartedAt: number | null = null;
let genProcess: ChildProcess | null = null;
let pipProcess: ChildProcess | null = null;
let liveRuntimeState: Record<string, unknown> | null = null;
const activeSessions = new Set<string>();

function nowTimeStr(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

function pushLog(message: string, level: LogEntry['level'] = 'info', source: LogEntry['source'] = 'system', ts?: string): void {
  const entry: LogEntry = {
    id: logSeq++,
    ts: ts || nowTimeStr(),
    level,
    message,
    source,
  };
  logs.push(entry);
  if (logs.length > MAX_LOGS) {
    logs = logs.slice(-MAX_LOGS);
  }
  const payload = `event: log\ndata: ${JSON.stringify(entry)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function broadcastStateEvent(): void {
  const payload = `event: state\ndata: ${JSON.stringify(buildFullState())}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

function getConfig(): BotConfig {
  const raw = readJsonSafe<Partial<BotConfig>>(CONFIG_FILE, {});
  return { ...DEFAULT_CONFIG, ...raw };
}

function maskWebhook(url?: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 3) {
      return `${parsed.origin}/api/webhooks/${parts[2].slice(0, 4)}****/****`;
    }
    return `${parsed.origin}/****`;
  } catch {
    return '****';
  }
}

function sanitizeConfigForClient(cfg: BotConfig) {
  const webhook = cfg.discordWebhookUrl || process.env.DISCORD_WEBHOOK_URL || '';
  return {
    playMode: cfg.playMode,
    userGameUid: cfg.userGameUid,
    teamBots: cfg.teamBots,
    clanId: cfg.clanId,
    autoJoinClan: cfg.autoJoinClan,
    genNamePrefix: cfg.genNamePrefix,
    defaultRegion: cfg.defaultRegion,
    startMatchInterval: cfg.startMatchInterval,
    newMatchDelay: cfg.newMatchDelay,
    matchSearchTimeout: cfg.matchSearchTimeout,
    maxConcurrentMatches: cfg.maxConcurrentMatches,
    safePlayMode: cfg.safePlayMode,
    enableSpeedMovement: cfg.enableSpeedMovement,
    enableHttpPing: cfg.enableHttpPing,
    enableUdpSharding: cfg.enableUdpSharding,
    autoGenerateMissing: cfg.autoGenerateMissing,
    discordNotifyGlory: Boolean(cfg.discordNotifyGlory),
    hasDiscordWebhook: Boolean(webhook),
    discordWebhookMasked: maskWebhook(webhook),
  };
}

function resolvePythonBin(): string {
  const candidates = [
    process.env.PYTHON_BIN,
    '/opt/venv/bin/python3',
    '/opt/venv/bin/python',
    'python3',
    'python',
  ].filter(Boolean) as string[];

  for (const cand of candidates) {
    if (cand.startsWith('/')) {
      if (fs.existsSync(cand)) return cand;
    } else {
      return cand;
    }
  }
  return 'python3';
}

interface PythonEnvStatus {
  pythonBin: string;
  pythonAvailable: boolean;
  pipAvailable: boolean;
  pythonVersion: string;
  depsReady: boolean;
  missingModules: string[];
  checkedAt: number;
}

let cachedPyEnv: PythonEnvStatus | null = null;

function checkPythonEnv(force = false): Promise<PythonEnvStatus> {
  if (cachedPyEnv && !force && Date.now() - cachedPyEnv.checkedAt < 15000) {
    return Promise.resolve(cachedPyEnv);
  }
  const pyBin = resolvePythonBin();
  return new Promise((resolve) => {
    const checkCode = [
      'import sys, json, importlib.util',
      'mods = ["httpx", "requests", "Crypto", "google.protobuf", "protobuf_decoder", "google_play_scraper"]',
      'missing = []',
      'for m in mods:',
      '    try:',
      '        __import__(m)',
      '    except Exception:',
      '        missing.append(m)',
      'has_pip = importlib.util.find_spec("pip") is not None',
      'print(json.dumps({"version": sys.version.split()[0], "missing": missing, "pip": has_pip}))',
    ].join('\n');

    const proc = spawn(pyBin, ['-c', checkCode], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    proc.stdout.on('data', (chunk) => {
      out += chunk.toString();
    });
    proc.on('error', () => {
      cachedPyEnv = {
        pythonBin: pyBin,
        pythonAvailable: false,
        pipAvailable: false,
        pythonVersion: '',
        depsReady: false,
        missingModules: ['python3'],
        checkedAt: Date.now(),
      };
      resolve(cachedPyEnv);
    });
    proc.on('close', (code) => {
      try {
        const parsed = JSON.parse(out.trim()) as { version: string; missing: string[]; pip?: boolean };
        cachedPyEnv = {
          pythonBin: pyBin,
          pythonAvailable: code === 0,
          pipAvailable: Boolean(parsed.pip),
          pythonVersion: parsed.version || '',
          depsReady: Array.isArray(parsed.missing) && parsed.missing.length === 0,
          missingModules: parsed.missing || [],
          checkedAt: Date.now(),
        };
      } catch {
        cachedPyEnv = {
          pythonBin: pyBin,
          pythonAvailable: false,
          pipAvailable: false,
          pythonVersion: '',
          depsReady: false,
          missingModules: ['httpx', 'requests', 'pycryptodome', 'protobuf'],
          checkedAt: Date.now(),
        };
      }
      resolve(cachedPyEnv);
    });
  });
}

function sendBotCommand(cmd: Record<string, unknown>): void {
  if (!botProcess) return;
  try {
    fs.appendFileSync(COMMANDS_FILE, `${JSON.stringify(cmd)}\n`, 'utf-8');
  } catch (err) {
    pushLog(`Failed to queue bot command: ${String(err)}`, 'error', 'system');
  }
}

function getMergedAccounts() {
  const stored = readJsonSafe<Array<Record<string, unknown>>>(ACCOUNTS_FILE, []);
  const tokenCache = readJsonSafe<Record<string, Record<string, unknown>>>(TOKEN_CACHE_FILE, {});
  const clanJoinedList = readJsonSafe<string[]>(CLAN_STATE_FILE, []);
  const clanSet = new Set(Array.isArray(clanJoinedList) ? clanJoinedList.map(String) : []);
  const runtimeRaw = liveRuntimeState || readJsonSafe<Record<string, unknown> | null>(RUNTIME_STATE_FILE, null);
  const runtimeAccounts = Array.isArray(runtimeRaw?.accounts)
    ? (runtimeRaw.accounts as Array<Record<string, unknown>>)
    : [];

  const runtimeByUid = new Map<string, Record<string, unknown>>();
  for (const ra of runtimeAccounts) {
    if (ra.uid) runtimeByUid.set(String(ra.uid), ra);
    if (ra.auth_uid) runtimeByUid.set(String(ra.auth_uid), ra);
  }

  const seen = new Set<string>();
  const merged = stored.map((acc) => {
    const uid = String(acc.uid || '');
    const tok = typeof acc.token === 'string' ? acc.token : '';
    const key = uid || tok.slice(0, 12);
    seen.add(key);

    const cached = uid ? tokenCache[uid] : undefined;
    const live = runtimeByUid.get(uid);
    const gameId = String(live?.uid || cached?.account_id || acc.account_id || '');
    if (gameId) seen.add(gameId);

    const isRunning = Boolean(botProcess);
    return {
      uid: uid || key,
      authUid: uid,
      gameId,
      hasPassword: Boolean(acc.password),
      hasToken: Boolean(tok),
      nickname: String(live?.nickname || cached?.nickname || acc.name || (uid ? `Player_${uid}` : 'Token_Bot')),
      region: String(live?.region || cached?.region || acc.region || 'BD'),
      level: Number(live?.level ?? cached?.level ?? acc.level ?? 1),
      exp: Number(live?.exp ?? cached?.exp ?? acc.exp ?? 0),
      likes: Number(live?.likes ?? cached?.likes ?? 0),
      status: isRunning ? String(live?.status || 'CONNECTING') : 'OFFLINE',
      activeMatches: isRunning ? Number(live?.active_matches ?? 0) : 0,
      matchesPlayed: Number(live?.matches_played ?? 0),
      paused: Boolean(live?.paused ?? false),
      clanJoined: clanSet.has(uid) || (gameId ? clanSet.has(gameId) : false),
    };
  });

  // Also include any dynamic live accounts not yet written into accounts.json
  for (const ra of runtimeAccounts) {
    const uid = String(ra.uid || '');
    const authUid = String(ra.auth_uid || '');
    if (!seen.has(uid) && (!authUid || !seen.has(authUid))) {
      merged.push({
        uid,
        authUid,
        gameId: uid,
        hasPassword: false,
        hasToken: false,
        nickname: String(ra.nickname || `Player_${uid}`),
        region: String(ra.region || 'BD'),
        level: Number(ra.level ?? 1),
        exp: Number(ra.exp ?? 0),
        likes: Number(ra.likes ?? 0),
        status: botProcess ? String(ra.status || 'ONLINE') : 'OFFLINE',
        activeMatches: botProcess ? Number(ra.active_matches ?? 0) : 0,
        matchesPlayed: Number(ra.matches_played ?? 0),
        paused: Boolean(ra.paused ?? false),
        clanJoined: clanSet.has(uid) || (authUid ? clanSet.has(authUid) : false),
      });
    }
  }

  return merged;
}

function buildFullState() {
  const gloryData = readJsonSafe<{ glory?: number; updated_at?: string }>(GLORY_FILE, { glory: 0 });
  const clanJoined = readJsonSafe<string[]>(CLAN_STATE_FILE, []);
  const cfg = getConfig();
  const accounts = getMergedAccounts();
  const runtimeRaw = liveRuntimeState || readJsonSafe<Record<string, unknown> | null>(RUNTIME_STATE_FILE, null);

  const running = Boolean(botProcess);
  const uptimeSec = running && botStartedAt ? Math.floor((Date.now() - botStartedAt) / 1000) : 0;

  return {
    bot: {
      running,
      pid: botProcess?.pid ?? null,
      startedAt: botStartedAt,
      uptimeSec,
      generating: Boolean(genProcess),
      installingDeps: Boolean(pipProcess),
    },
    glory: {
      total: Number(runtimeRaw?.glory ?? gloryData.glory ?? 0),
      updatedAt: gloryData.updated_at || null,
    },
    matches: {
      started: Number(runtimeRaw?.total_matches_started ?? 0),
      completed: Number(runtimeRaw?.total_matches_completed ?? 0),
      activeNow: accounts.reduce((acc, item) => acc + (item.activeMatches || 0), 0),
    },
    clan: {
      configuredId: cfg.clanId,
      autoJoin: cfg.autoJoinClan,
      joinedCount: Array.isArray(clanJoined) ? clanJoined.length : 0,
      joinedUids: Array.isArray(clanJoined) ? clanJoined : [],
    },
    config: sanitizeConfigForClient(cfg),
    accounts,
    pythonEnv: cachedPyEnv,
    railway: {
      detected: Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID),
      environment: process.env.RAILWAY_ENVIRONMENT || null,
      port: PORT,
    },
    authRequired: Boolean((process.env.ADMIN_PIN || '').trim()),
  };
}

let lastNotifiedGlory = Number(readJsonSafe<{ glory?: number }>(GLORY_FILE, { glory: 0 }).glory ?? 0);

async function maybeNotifyDiscordGlory(newGlory: number): Promise<void> {
  const cfg = getConfig();
  if (!cfg.discordNotifyGlory || newGlory <= lastNotifiedGlory) {
    lastNotifiedGlory = newGlory;
    return;
  }
  const delta = newGlory - lastNotifiedGlory;
  lastNotifiedGlory = newGlory;
  const webhook = (cfg.discordWebhookUrl || process.env.DISCORD_WEBHOOK_URL || '').trim();
  if (!webhook) return;

  try {
    const parsed = new URL(webhook);
    if (
      parsed.protocol !== 'https:' ||
      (parsed.hostname !== 'discord.com' && parsed.hostname !== 'discordapp.com') ||
      !parsed.pathname.startsWith('/api/webhooks/')
    ) {
      return;
    }
    await fetch(parsed.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: `CDX Glory Update: +${delta} Glory | Total: **${newGlory}**`,
      }),
    });
  } catch {
    // Do not interrupt bot operations on webhook failure
  }
}

async function startBotEngine(): Promise<{ ok: boolean; error?: string }> {
  if (botProcess) {
    return { ok: false, error: 'Bot engine is already running.' };
  }
  const env = await checkPythonEnv(true);
  if (!env.pythonAvailable || !env.depsReady) {
    const msg = !env.pythonAvailable
      ? 'Python 3 runtime not found on PATH.'
      : `Missing Python packages (${env.missingModules.join(', ')}). Click "Install Python Deps" or deploy with the included Dockerfile to Railway.`;
    pushLog(msg, 'error', 'system');
    return { ok: false, error: msg };
  }

  liveRuntimeState = null;
  if (fs.existsSync(COMMANDS_FILE)) {
    try {
      fs.unlinkSync(COMMANDS_FILE);
    } catch {
      // ignore
    }
  }

  pushLog(`Starting bot engine using ${env.pythonBin} (Python ${env.pythonVersion})...`, 'info', 'system');

  const child = spawn(env.pythonBin, ['-u', RUNNER_SCRIPT], {
    cwd: BOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONUNBUFFERED: '1' },
  });

  botProcess = child;
  botStartedAt = Date.now();
  broadcastStateEvent();

  const rlOut = readline.createInterface({ input: child.stdout });
  rlOut.on('line', (line) => {
    if (line.startsWith('__BOT_LOG__')) {
      try {
        const parsed = JSON.parse(line.slice('__BOT_LOG__'.length)) as {
          ts?: string;
          level?: LogEntry['level'];
          message?: string;
        };
        const lvl = (['info', 'success', 'warning', 'error'].includes(String(parsed.level))
          ? parsed.level
          : 'info') as LogEntry['level'];
        pushLog(String(parsed.message ?? ''), lvl, 'bot', parsed.ts);
        return;
      } catch {
        // fallback below
      }
    }
    if (line.startsWith('__BOT_STATE__')) {
      try {
        const snap = JSON.parse(line.slice('__BOT_STATE__'.length)) as Record<string, unknown>;
        liveRuntimeState = snap;
        if (typeof snap.glory === 'number') {
          void maybeNotifyDiscordGlory(snap.glory);
        }
        broadcastStateEvent();
        return;
      } catch {
        // ignore parse error
      }
    }
    if (line.trim()) {
      pushLog(line, 'info', 'bot');
    }
  });

  const rlErr = readline.createInterface({ input: child.stderr });
  rlErr.on('line', (line) => {
    if (line.trim()) {
      pushLog(line, 'error', 'bot');
    }
  });

  child.on('exit', (code, signal) => {
    botProcess = null;
    botStartedAt = null;
    liveRuntimeState = null;
    pushLog(`Bot engine exited (code=${code ?? 'null'}, signal=${signal ?? 'none'}).`, code === 0 ? 'info' : 'warning', 'system');
    broadcastStateEvent();
  });

  return { ok: true };
}

function stopBotEngine(): Promise<void> {
  return new Promise((resolve) => {
    if (!botProcess) {
      resolve();
      return;
    }
    const target = botProcess;
    pushLog('Stopping bot engine gracefully...', 'warning', 'system');
    const forceTimer = setTimeout(() => {
      try {
        target.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, 5000);

    target.once('exit', () => {
      clearTimeout(forceTimer);
      resolve();
    });

    try {
      target.kill('SIGTERM');
    } catch {
      clearTimeout(forceTimer);
      botProcess = null;
      botStartedAt = null;
      resolve();
    }
  });
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const configuredPin = (process.env.ADMIN_PIN || '').trim();
  if (!configuredPin) {
    next();
    return;
  }
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || !activeSessions.has(token)) {
    res.status(401).json({ error: 'Admin unlock required.' });
    return;
  }
  next();
}

function validateDiscordWebhook(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (
      u.protocol === 'https:' &&
      (u.hostname === 'discord.com' || u.hostname === 'discordapp.com') &&
      u.pathname.startsWith('/api/webhooks/')
    ) {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

const ZIP_SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.git',
  '.aistudio',
  '__pycache__',
  '.venv',
  'venv',
  'public',
]);

function shouldSkipZipFile(relPosix: string): boolean {
  const base = path.posix.basename(relPosix);
  if (base === '.DS_Store') return true;
  if (base.startsWith('.env') && base !== '.env.example') return true;
  if (base.endsWith('.log') || base.endsWith('.tmp')) return true;
  if (
    relPosix === 'bot/runtime_state.json' ||
    relPosix === 'bot/commands.jsonl' ||
    relPosix === 'bot/discord_config.json'
  ) {
    return true;
  }
  return false;
}

function collectZipFiles(rootDir: string): Array<{ relPath: string; data: Buffer }> {
  const out: Array<{ relPath: string; data: Buffer }> = [];

  function walk(absDir: string, relDir: string) {
    const items = fs.readdirSync(absDir, { withFileTypes: true });
    for (const item of items) {
      if (item.isSymbolicLink()) continue;
      const relPosix = relDir ? `${relDir}/${item.name}` : item.name;
      const absPath = path.join(absDir, item.name);
      if (item.isDirectory()) {
        if (ZIP_SKIP_DIRS.has(item.name)) continue;
        walk(absPath, relPosix);
      } else if (item.isFile()) {
        if (shouldSkipZipFile(relPosix)) continue;
        let data = fs.readFileSync(absPath);
        if (relPosix === 'bot/bot_config.json') {
          try {
            const parsed = JSON.parse(data.toString('utf-8')) as Record<string, unknown>;
            parsed.discordWebhookUrl = '';
            data = Buffer.from(JSON.stringify(parsed, null, 2) + '\n', 'utf-8');
          } catch {
            // keep original if parse fails
          }
        }
        out.push({ relPath: relPosix, data });
      }
    }
  }

  walk(rootDir, '');
  return out;
}

function buildProjectZipBuffer(rootDir: string): Buffer {
  const files = collectZipFiles(rootDir);
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.relPath, 'utf-8');
    const crc = zlib.crc32(file.data) >>> 0;
    const compressed = zlib.deflateRawSync(file.data, { level: 6 });

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, compressed);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

async function bootstrapServer() {
  await checkPythonEnv(true);
  pushLog('Control server initialized and ready.', 'success', 'system');

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));

  // Health endpoint for Railway & platform checks
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      botRunning: Boolean(botProcess),
      port: PORT,
      uptime: process.uptime(),
    });
  });

  // Auth status & PIN login (active only when ADMIN_PIN env var is set)
  app.post('/api/auth/login', (req, res) => {
    const configuredPin = (process.env.ADMIN_PIN || '').trim();
    if (!configuredPin) {
      res.json({ ok: true, authRequired: false });
      return;
    }
    const provided = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const a = Buffer.from(provided);
    const b = Buffer.from(configuredPin);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Invalid admin PIN.' });
      return;
    }
    const token = crypto.randomBytes(24).toString('hex');
    activeSessions.add(token);
    res.json({ ok: true, authRequired: true, token });
  });

  app.get('/api/state', async (req, res) => {
    if (req.query.refreshPy === '1') {
      await checkPythonEnv(true);
    }
    res.json(buildFullState());
  });

  app.get('/api/logs', (_req, res) => {
    res.json({ logs });
  });

  app.get('/api/logs/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseClients.add(res);
    res.write(`event: init\ndata: ${JSON.stringify({ logs: logs.slice(-200), state: buildFullState() })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.get('/api/logs/download', (_req, res) => {
    const content = logs.map((l) => `[${l.ts}] [${l.source.toUpperCase()}] [${l.level.toUpperCase()}] ${l.message}`).join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cdx-bot-logs-${new Date().toISOString().slice(0, 10)}.txt"`);
    res.send(content);
  });

  app.get('/api/project/download-zip', requireAdminAuth, (_req, res) => {
    try {
      const zipBuffer = buildProjectZipBuffer(__dirname);
      const filename = `cdx-glory-railway-${new Date().toISOString().slice(0, 10)}.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
      pushLog(`Project ZIP package exported (${(zipBuffer.length / 1024).toFixed(1)} KB).`, 'info', 'system');
    } catch (err) {
      res.status(500).json({ error: `Failed to build ZIP package: ${String(err)}` });
    }
  });

  app.post('/api/logs/clear', requireAdminAuth, (_req, res) => {
    logs = [];
    pushLog('Log buffer cleared by operator.', 'info', 'system');
    res.json({ ok: true });
  });

  // Bot process controls
  app.post('/api/bot/start', requireAdminAuth, async (_req, res) => {
    const result = await startBotEngine();
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, state: buildFullState() });
  });

  app.post('/api/bot/stop', requireAdminAuth, async (_req, res) => {
    await stopBotEngine();
    broadcastStateEvent();
    res.json({ ok: true, state: buildFullState() });
  });

  app.post('/api/bot/restart', requireAdminAuth, async (_req, res) => {
    await stopBotEngine();
    const result = await startBotEngine();
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, state: buildFullState() });
  });

  // Install Python requirements (useful for fresh environments outside Docker)
  app.post('/api/python/install-deps', requireAdminAuth, async (_req, res) => {
    if (pipProcess) {
      res.status(409).json({ error: 'Python dependency installation is already running.' });
      return;
    }
    const pyBin = resolvePythonBin();
    pushLog(`Installing Python packages from bot/requirements.txt using ${pyBin}...`, 'info', 'system');
    const child = spawn(pyBin, ['-m', 'pip', 'install', '--break-system-packages', '-r', REQUIREMENTS_FILE], {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    pipProcess = child;
    broadcastStateEvent();

    readline.createInterface({ input: child.stdout }).on('line', (ln) => {
      if (ln.trim()) pushLog(ln, 'info', 'system');
    });
    readline.createInterface({ input: child.stderr }).on('line', (ln) => {
      if (ln.trim()) pushLog(ln, 'warning', 'system');
    });

    child.on('exit', async (code) => {
      pipProcess = null;
      await checkPythonEnv(true);
      if (code === 0) {
        pushLog('Python dependencies installed successfully.', 'success', 'system');
      } else {
        pushLog(`pip install finished with code ${code}.`, 'error', 'system');
      }
      broadcastStateEvent();
    });

    res.json({ ok: true, started: true });
  });

  // Configuration endpoints
  app.get('/api/config', (_req, res) => {
    res.json({ config: sanitizeConfigForClient(getConfig()) });
  });

  app.post('/api/config', requireAdminAuth, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const current = getConfig();

    const playMode = body.playMode === 'with_me' ? 'with_me' : 'normal';
    const userGameUid = typeof body.userGameUid === 'string' ? body.userGameUid.trim() : current.userGameUid;
    if (playMode === 'with_me' && !/^\d{5,15}$/.test(userGameUid)) {
      res.status(400).json({ error: 'Valid numeric Game UID (5-15 digits) is required for Play With Me mode.' });
      return;
    }

    const clanId = typeof body.clanId === 'string' ? body.clanId.trim() : current.clanId;
    if (clanId && !/^\d{5,15}$/.test(clanId)) {
      res.status(400).json({ error: 'Clan ID must be numeric (5-15 digits) or empty.' });
      return;
    }

    const regionRaw = typeof body.defaultRegion === 'string' ? body.defaultRegion.trim().toUpperCase() : current.defaultRegion;
    const defaultRegion = VALID_REGIONS.has(regionRaw) ? regionRaw : current.defaultRegion;

    let webhookToSave = current.discordWebhookUrl || '';
    if (typeof body.discordWebhookUrl === 'string') {
      const validated = validateDiscordWebhook(body.discordWebhookUrl);
      if (validated === null) {
        res.status(400).json({ error: 'Discord Webhook URL must be a valid https://discord.com/api/webhooks/... URL.' });
        return;
      }
      webhookToSave = validated;
    }

    const rawPrefix = typeof body.genNamePrefix === 'string' ? body.genNamePrefix.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 10) : current.genNamePrefix;
    const cleanPrefix = rawPrefix ? (rawPrefix.endsWith('_') ? rawPrefix : `${rawPrefix}_`) : 'CDX_';

    const nextConfig: BotConfig = {
      playMode,
      userGameUid: playMode === 'with_me' ? userGameUid : '',
      teamBots: playMode === 'with_me' ? 3 : Math.max(1, Math.min(12, Number(body.teamBots ?? current.teamBots) || 4)),
      clanId,
      autoJoinClan: Boolean(body.autoJoinClan) && Boolean(clanId),
      genNamePrefix: cleanPrefix,
      defaultRegion,
      startMatchInterval: Math.max(0.005, Math.min(10, Number(body.startMatchInterval ?? current.startMatchInterval) || 0.015)),
      newMatchDelay: Math.max(0, Math.min(60, Number(body.newMatchDelay ?? current.newMatchDelay) || 0.005)),
      matchSearchTimeout: Math.max(15, Math.min(180, Number(body.matchSearchTimeout ?? current.matchSearchTimeout) || 45)),
      maxConcurrentMatches: Math.max(0, Math.min(50, Number(body.maxConcurrentMatches ?? current.maxConcurrentMatches) || 0)),
      safePlayMode: body.safePlayMode !== undefined ? Boolean(body.safePlayMode) : current.safePlayMode,
      enableSpeedMovement: body.enableSpeedMovement !== undefined ? Boolean(body.enableSpeedMovement) : current.enableSpeedMovement,
      enableHttpPing: body.enableHttpPing !== undefined ? Boolean(body.enableHttpPing) : current.enableHttpPing,
      enableUdpSharding: body.enableUdpSharding !== undefined ? Boolean(body.enableUdpSharding) : current.enableUdpSharding,
      autoGenerateMissing: body.autoGenerateMissing !== undefined ? Boolean(body.autoGenerateMissing) : current.autoGenerateMissing,
      discordWebhookUrl: webhookToSave,
      discordNotifyGlory: body.discordNotifyGlory !== undefined ? Boolean(body.discordNotifyGlory) : current.discordNotifyGlory,
    };

    writeJsonAtomic(CONFIG_FILE, nextConfig);
    pushLog(`Configuration updated (Mode: ${nextConfig.playMode === 'with_me' ? `3 bots + UID ${nextConfig.userGameUid}` : `${nextConfig.teamBots} bots`}, Clan: ${nextConfig.clanId || 'None'}).`, 'success', 'system');
    sendBotCommand({ action: 'reload_config' });
    broadcastStateEvent();

    res.json({ ok: true, config: sanitizeConfigForClient(nextConfig) });
  });

  // Accounts management
  app.get('/api/accounts', (_req, res) => {
    res.json({ accounts: getMergedAccounts() });
  });

  app.post('/api/accounts', requireAdminAuth, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
    const password = typeof body.password === 'string' ? body.password.trim() : '';
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 24) : '';
    const regionRaw = typeof body.region === 'string' ? body.region.trim().toUpperCase() : 'BD';
    const region = VALID_REGIONS.has(regionRaw) ? regionRaw : 'BD';

    const existing = readJsonSafe<Array<Record<string, unknown>>>(ACCOUNTS_FILE, []);

    if (token) {
      if (token.length < 16) {
        res.status(400).json({ error: 'Token looks too short.' });
        return;
      }
      const entry = { token, name: name || 'Token_Bot', region, status: 'ACTIVE' };
      existing.push(entry);
      writeJsonAtomic(ACCOUNTS_FILE, existing);
      sendBotCommand({ action: 'add_account', account: entry });
      pushLog('Added token account to squad roster.', 'success', 'system');
      broadcastStateEvent();
      res.json({ ok: true });
      return;
    }

    if (!/^\d{5,15}$/.test(uid) || password.length < 6) {
      res.status(400).json({ error: 'Provide a valid numeric Guest UID and password (min 6 chars), or a valid token.' });
      return;
    }

    if (existing.some((a) => String(a.uid) === uid)) {
      res.status(409).json({ error: `Account UID ${uid} is already saved.` });
      return;
    }

    const entry = { uid, password, name: name || `CDX_${uid.slice(-4)}`, region, level: 1, exp: 0, status: 'ACTIVE' };
    existing.push(entry);
    writeJsonAtomic(ACCOUNTS_FILE, existing);
    sendBotCommand({ action: 'add_account', account: entry });
    pushLog(`Added guest account ${uid} to squad roster.`, 'success', 'system');
    broadcastStateEvent();
    res.json({ ok: true });
  });

  app.delete('/api/accounts/:uid', requireAdminAuth, (req, res) => {
    const uid = String(req.params.uid || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'Account UID required.' });
      return;
    }
    const existing = readJsonSafe<Array<Record<string, unknown>>>(ACCOUNTS_FILE, []);
    const filtered = existing.filter((a) => String(a.uid || '') !== uid && String(a.token || '').slice(0, 12) !== uid);
    if (filtered.length === existing.length) {
      res.status(404).json({ error: 'Account not found in saved list.' });
      return;
    }
    writeJsonAtomic(ACCOUNTS_FILE, filtered);
    sendBotCommand({ action: 'remove_account', uid });
    pushLog(`Removed account ${uid} from roster.`, 'warning', 'system');
    broadcastStateEvent();
    res.json({ ok: true });
  });

  app.post('/api/accounts/:uid/pause', requireAdminAuth, (req, res) => {
    const uid = String(req.params.uid || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'UID required.' });
      return;
    }
    if (!botProcess) {
      res.status(400).json({ error: 'Start the bot engine first to pause or resume active workers.' });
      return;
    }
    const mode = req.body?.paused;
    const action = mode === true ? 'pause' : mode === false ? 'resume' : 'toggle_pause';
    sendBotCommand({ action, uid });
    res.json({ ok: true });
  });

  app.post('/api/accounts/:uid/refresh', requireAdminAuth, (req, res) => {
    const uid = String(req.params.uid || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'UID required.' });
      return;
    }
    if (!botProcess) {
      res.status(400).json({ error: 'Start the bot engine first to refresh live profiles.' });
      return;
    }
    sendBotCommand({ action: 'refresh', uid });
    res.json({ ok: true });
  });

  app.post('/api/accounts/generate', requireAdminAuth, async (req, res) => {
    if (genProcess) {
      res.status(409).json({ error: 'Guest account generation is already in progress.' });
      return;
    }
    const env = await checkPythonEnv(true);
    if (!env.pythonAvailable || !env.depsReady) {
      res.status(400).json({
        error: !env.pythonAvailable
          ? 'Python 3 is unavailable.'
          : `Missing Python dependencies (${env.missingModules.join(', ')}). Install dependencies or run on Railway.`,
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const count = Math.max(1, Math.min(20, Number(body.count ?? 4) || 4));
    const regionRaw = typeof body.region === 'string' ? body.region.trim().toUpperCase() : 'BD';
    const region = VALID_REGIONS.has(regionRaw) ? regionRaw : 'BD';
    const prefix = (typeof body.prefix === 'string' ? body.prefix : 'CDX').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'CDX';
    const active = body.active !== false;

    pushLog(`Starting Guest Generator: ${count} account(s), region ${region}, prefix ${prefix}_, active=${active}...`, 'info', 'generator');

    const child = spawn(
      env.pythonBin,
      ['-u', GEN_SCRIPT, '--count', String(count), '--region', region, '--prefix', prefix, '--active', active ? 'true' : 'false'],
      { cwd: BOT_DIR, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUNBUFFERED: '1' } }
    );
    genProcess = child;
    broadcastStateEvent();

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (line.startsWith('__GEN_DONE__')) {
        try {
          const summary = JSON.parse(line.slice('__GEN_DONE__'.length)) as {
            created: number;
            accounts: Array<{ uid?: string; name?: string }>;
          };
          pushLog(`Guest generation finished: ${summary.created}/${count} accounts saved to accounts.json.`, 'success', 'generator');
          if (botProcess && Array.isArray(summary.accounts)) {
            const allAccs = readJsonSafe<Array<Record<string, unknown>>>(ACCOUNTS_FILE, []);
            for (const item of summary.accounts) {
              const found = allAccs.find((a) => String(a.uid) === String(item.uid));
              if (found) sendBotCommand({ action: 'add_account', account: found });
            }
          }
          return;
        } catch {
          // ignore
        }
      }
      if (line.trim()) {
        const lvl: LogEntry['level'] = line.includes('[OK]')
          ? 'success'
          : line.includes('[WARN]') || line.includes('429')
            ? 'warning'
            : 'info';
        pushLog(line, lvl, 'generator');
      }
    });

    readline.createInterface({ input: child.stderr }).on('line', (line) => {
      if (line.trim()) pushLog(line, 'error', 'generator');
    });

    child.on('exit', () => {
      genProcess = null;
      broadcastStateEvent();
    });

    res.json({ ok: true, count, region, prefix, active });
  });

  // Glory & Clan controls
  app.post('/api/glory/update', requireAdminAuth, (req, res) => {
    const val = Math.max(0, Math.floor(Number(req.body?.glory ?? 0) || 0));
    writeJsonAtomic(GLORY_FILE, { glory: val, updated_at: new Date().toISOString() });
    pushLog(`Glory counter set to ${val} by operator.`, 'info', 'system');
    broadcastStateEvent();
    res.json({ ok: true, glory: val });
  });

  app.post('/api/clan/reset', requireAdminAuth, (_req, res) => {
    writeJsonAtomic(CLAN_STATE_FILE, []);
    pushLog('Cleared clan_state.json — bots will re-apply to configured Clan ID on next login.', 'warning', 'system');
    broadcastStateEvent();
    res.json({ ok: true });
  });

  // Vite dev middleware vs Production static serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`CDX Glory Control Server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = async () => {
    await stopBotEngine();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

void bootstrapServer();
