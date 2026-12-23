import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import type { AccountItem, AppState } from '../types';

interface DashboardViewProps {
  state: AppState;
  busyAction: string | null;
  onStartBot: () => void;
  onStopBot: () => void;
  onRestartBot: () => void;
  onInstallPythonDeps: () => void;
  onTogglePauseAccount: (uid: string) => void;
  onRefreshAccount: (uid: string) => void;
  onDeleteAccount: (uid: string) => void;
  onNavigate: (tab: 'dashboard' | 'logs' | 'admin' | 'railway') => void;
}

function formatUptime(sec: number): string {
  if (!sec || sec < 0) return '00:00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

function statusTone(status: string): string {
  const up = status.toUpperCase();
  if (up === 'ONLINE' || up === 'IN_MATCH') return 'text-emerald-700 bg-emerald-50 border-emerald-200';
  if (up === 'SEARCHING' || up === 'CONNECTING') return 'text-blue-700 bg-blue-50 border-blue-200';
  if (up === 'PAUSED') return 'text-amber-700 bg-amber-50 border-amber-200';
  if (up === 'ERROR' || up === 'BANNED') return 'text-red-700 bg-red-50 border-red-200';
  return 'text-slate-600 bg-slate-100 border-slate-200';
}

function avatarAccent(name: string): string {
  const code = name.charCodeAt(0) || 0;
  const tones = [
    'bg-indigo-50 text-indigo-700 border-indigo-200',
    'bg-emerald-50 text-emerald-700 border-emerald-200',
    'bg-sky-50 text-sky-700 border-sky-200',
    'bg-violet-50 text-violet-700 border-violet-200',
  ];
  return tones[code % tones.length];
}

export function DashboardView({
  state,
  busyAction,
  onStartBot,
  onStopBot,
  onRestartBot,
  onInstallPythonDeps,
  onTogglePauseAccount,
  onRefreshAccount,
  onDeleteAccount,
  onNavigate,
}: DashboardViewProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ONLINE' | 'PAUSED' | 'OFFLINE'>('ALL');
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);

  const onlineCount = useMemo(
    () => state.accounts.filter((a) => ['ONLINE', 'SEARCHING', 'IN_MATCH', 'CONNECTING'].includes(a.status.toUpperCase())).length,
    [state.accounts]
  );

  const filteredAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.accounts.filter((acc) => {
      if (statusFilter === 'ONLINE' && !['ONLINE', 'SEARCHING', 'IN_MATCH', 'CONNECTING'].includes(acc.status.toUpperCase())) {
        return false;
      }
      if (statusFilter === 'PAUSED' && !acc.paused && acc.status.toUpperCase() !== 'PAUSED') {
        return false;
      }
      if (statusFilter === 'OFFLINE' && acc.status.toUpperCase() !== 'OFFLINE') {
        return false;
      }
      if (!q) return true;
      return (
        acc.uid.toLowerCase().includes(q) ||
        acc.nickname.toLowerCase().includes(q) ||
        acc.region.toLowerCase().includes(q) ||
        acc.gameId.toLowerCase().includes(q)
      );
    });
  }, [state.accounts, query, statusFilter]);

  const pyReady = Boolean(state.pythonEnv?.pythonAvailable && state.pythonEnv?.depsReady);

  return (
    <div className="space-y-6">
      {!pyReady && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="rounded-lg border border-amber-200 bg-white p-2 text-amber-600">
              <AlertTriangle className="h-4 w-4 shrink-0" />
            </div>
            <div>
              <p className="text-sm font-semibold text-amber-950">
                {state.pythonEnv?.pipAvailable
                  ? 'Python Bot Dependencies Required in Current Container'
                  : 'Preview Sandbox: Node.js Only (Deploy to Railway for Live Bot Engine)'}
              </p>
              <p className="mt-0.5 text-xs text-amber-800">
                {state.pythonEnv?.pythonAvailable
                  ? state.pythonEnv.pipAvailable
                    ? `Python ${state.pythonEnv.pythonVersion} found, missing: ${state.pythonEnv.missingModules.join(', ')}. Click Install Python Deps or deploy to Railway.`
                    : `Python ${state.pythonEnv.pythonVersion} is present without pip/packages (${state.pythonEnv.missingModules.join(', ')}) in this preview sandbox. Admin Panel, Accounts, Glory & Config work here; Start Bot & Guest Generator run live once deployed to Railway via the included Dockerfile.`
                  : 'Python 3 runtime not detected here. Deploy with the included Dockerfile on Railway for zero-setup execution.'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {state.pythonEnv?.pythonAvailable && state.pythonEnv?.pipAvailable && (
              <button
                type="button"
                onClick={onInstallPythonDeps}
                disabled={state.bot.installingDeps || busyAction === 'pip'}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-amber-500 disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                {state.bot.installingDeps ? 'Installing...' : 'Install Python Deps'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('railway')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 transition hover:bg-amber-100/60 whitespace-nowrap"
            >
              Railway Setup
            </button>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="surface-panel rounded-xl p-5 transition hover:border-slate-300">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Glory</span>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-emerald-600">
              <Trophy className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-display text-3xl font-extrabold tracking-tight text-slate-900 font-mono-num">
            {state.glory.total.toLocaleString()}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {state.glory.updatedAt
              ? `Updated ${new Date(state.glory.updatedAt).toLocaleString()}`
              : 'Synced with bot/glory.json'}
          </div>
        </div>

        <div className="surface-panel rounded-xl p-5 transition hover:border-slate-300">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Engine State</span>
            <div
              className={`rounded-lg border p-2 ${
                state.bot.running
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-600'
                  : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
            >
              <Zap className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2.5">
            <span className={`font-display text-2xl font-extrabold tracking-tight ${state.bot.running ? 'text-emerald-600' : 'text-slate-700'}`}>
              {state.bot.running ? 'RUNNING' : 'STOPPED'}
            </span>
            {state.bot.running && (
              <span className="font-mono-num text-xs text-slate-500">PID {state.bot.pid}</span>
            )}
          </div>
          <div className="mt-1.5 font-mono-num text-xs text-slate-500">
            Uptime: {formatUptime(state.bot.uptimeSec)}
          </div>
        </div>

        <div className="surface-panel rounded-xl p-5 transition hover:border-slate-300">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Squad Roster</span>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-2 text-blue-600">
              <Users className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-display text-3xl font-extrabold tracking-tight text-slate-900 font-mono-num">
            {onlineCount} <span className="text-lg font-semibold text-slate-400">/ {state.accounts.length}</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            Mode:{' '}
            <span className="font-medium text-slate-700">
              {state.config.playMode === 'with_me'
                ? `3 Bots + UID ${state.config.userGameUid}`
                : `${state.config.teamBots} Bot Auto-Squad`}
            </span>
          </div>
        </div>

        <div className="surface-panel rounded-xl p-5 transition hover:border-slate-300">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Matches & Clan</span>
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-indigo-600">
              <ShieldCheck className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-display text-3xl font-extrabold tracking-tight text-slate-900 font-mono-num">
            {state.matches.completed}{' '}
            <span className="text-sm font-medium text-slate-500">done ({state.matches.activeNow} live)</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            Clan: <span className="font-medium text-slate-700">{state.clan.configuredId ? `${state.clan.configuredId} (${state.clan.joinedCount} joined)` : `${state.clan.joinedCount} joined`}</span>
          </div>
        </div>
      </div>

      {/* Primary Control Bar */}
      <div className="surface-panel flex flex-col gap-4 rounded-xl p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900">Bot Engine Controls</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Launch, stop, or reload headless BR Ranked squad workers directly from this console.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {!state.bot.running ? (
            <button
              type="button"
              onClick={onStartBot}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-200 transition hover:bg-indigo-500 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-4 w-4 fill-current" />
              {busyAction === 'start' ? 'Starting...' : 'Start Bot Engine'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onRestartBot}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4 text-indigo-600" />
                {busyAction === 'restart' ? 'Restarting...' : 'Restart'}
              </button>
              <button
                type="button"
                onClick={onStopBot}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-red-200 transition hover:bg-red-500 disabled:opacity-50 whitespace-nowrap"
              >
                <Square className="h-4 w-4 fill-current" />
                {busyAction === 'stop' ? 'Stopping...' : 'Stop Engine'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50/70 hover:text-indigo-700 whitespace-nowrap"
          >
            <SlidersHorizontal className="h-4 w-4 text-indigo-600" />
            Configure Squad
          </button>
        </div>
      </div>

      {/* High-Density Squad Accounts Table */}
      <div className="surface-panel overflow-hidden rounded-xl">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Registered Squad Accounts ({filteredAccounts.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Synced from accounts.json & token_cache.json with live worker telemetry.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search UID, name, region..."
                className="w-56 rounded-lg border border-slate-200 bg-slate-50 py-2 pl-8.5 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-1 text-xs">
              {(['ALL', 'ONLINE', 'PAUSED', 'OFFLINE'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`rounded-md px-2.5 py-1 font-semibold transition ${
                    statusFilter === tab
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredAccounts.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-semibold text-slate-800">No matching accounts found</p>
            <p className="mt-1 text-xs text-slate-500">
              Generate guest accounts or add existing credentials from the Admin Panel.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
            >
              Open Guest Generator
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3">Account</th>
                  <th className="px-4 py-3">Auth / Game UID</th>
                  <th className="px-4 py-3">Region</th>
                  <th className="px-4 py-3 text-right">Lv / EXP</th>
                  <th className="px-4 py-3 text-right">Matches</th>
                  <th className="px-4 py-3">Clan</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAccounts.map((acc: AccountItem) => {
                  const initials = (acc.nickname || 'AY').slice(0, 2).toUpperCase();
                  return (
                    <tr key={acc.uid} className="h-12 transition hover:bg-slate-50/80">
                      <td className="px-5 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px] font-bold font-mono-num ${avatarAccent(acc.nickname)}`}>
                            {initials}
                          </div>
                          <span className="font-semibold text-slate-900">{acc.nickname}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono-num text-slate-700">
                        <div>{acc.uid}</div>
                        {acc.gameId && acc.gameId !== acc.uid && (
                          <div className="text-[10px] text-slate-400">ID: {acc.gameId}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono-num font-medium text-slate-700">{acc.region}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-800">
                        Lv.{acc.level} <span className="text-slate-400">/ {acc.exp}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-800">
                        {acc.matchesPlayed}
                        {acc.activeMatches > 0 && (
                          <span className="ml-1 font-semibold text-emerald-600">({acc.activeMatches})</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        {acc.clanJoined ? (
                          <span className="font-semibold text-emerald-600">Joined</span>
                        ) : (
                          <span className="text-slate-400">Pending</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`inline-block rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-semibold ${statusTone(acc.status)}`}>
                          {acc.status}
                        </span>
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            title={acc.paused ? 'Resume account' : 'Pause account'}
                            disabled={!state.bot.running}
                            onClick={() => onTogglePauseAccount(acc.uid)}
                            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-35"
                          >
                            {acc.paused ? <Play className="h-3.5 w-3.5 text-emerald-600" /> : <Pause className="h-3.5 w-3.5" />}
                          </button>
                          <button
                            type="button"
                            title="Refresh EXP & Profile"
                            disabled={!state.bot.running}
                            onClick={() => onRefreshAccount(acc.uid)}
                            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-35"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          {confirmDeleteUid === acc.uid ? (
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteAccount(acc.uid);
                                setConfirmDeleteUid(null);
                              }}
                              className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              title="Remove account"
                              onClick={() => setConfirmDeleteUid(acc.uid)}
                              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-400 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
