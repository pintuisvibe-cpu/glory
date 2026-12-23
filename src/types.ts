export type LogLevel = 'info' | 'success' | 'warning' | 'error';
export type LogSource = 'bot' | 'generator' | 'system';

export interface LogEntry {
  id: number;
  ts: string;
  level: LogLevel;
  message: string;
  source: LogSource;
}

export interface AccountItem {
  uid: string;
  authUid: string;
  gameId: string;
  hasPassword: boolean;
  hasToken: boolean;
  nickname: string;
  region: string;
  level: number;
  exp: number;
  likes: number;
  status: string;
  activeMatches: number;
  matchesPlayed: number;
  paused: boolean;
  clanJoined: boolean;
}

export interface BotConfigClient {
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
  discordNotifyGlory: boolean;
  hasDiscordWebhook: boolean;
  discordWebhookMasked: string;
}

export interface PythonEnvStatus {
  pythonBin: string;
  pythonAvailable: boolean;
  pipAvailable: boolean;
  pythonVersion: string;
  depsReady: boolean;
  missingModules: string[];
  checkedAt: number;
}

export interface AppState {
  bot: {
    running: boolean;
    pid: number | null;
    startedAt: number | null;
    uptimeSec: number;
    generating: boolean;
    installingDeps: boolean;
  };
  glory: {
    total: number;
    updatedAt: string | null;
  };
  matches: {
    started: number;
    completed: number;
    activeNow: number;
  };
  clan: {
    configuredId: string;
    autoJoin: boolean;
    joinedCount: number;
    joinedUids: string[];
  };
  config: BotConfigClient;
  accounts: AccountItem[];
  pythonEnv: PythonEnvStatus | null;
  railway: {
    detected: boolean;
    environment: string | null;
    port: number;
  };
  authRequired: boolean;
}
