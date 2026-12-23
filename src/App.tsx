import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cloud,
  Download,
  LayoutDashboard,
  Lock,
  ScrollText,
  Settings,
  Shield,
  X,
} from 'lucide-react';
import { AdminPanelView } from './components/AdminPanelView';
import { DashboardView } from './components/DashboardView';
import { LogsView } from './components/LogsView';
import { RailwayView } from './components/RailwayView';
import type { AppState, BotConfigClient, LogEntry } from './types';

type TabId = 'dashboard' | 'logs' | 'admin' | 'railway';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [state, setState] = useState<AppState | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const tokenRef = useRef<string | null>(null);
  useEffect(() => {
    tokenRef.current = adminToken;
  }, [adminToken]);

  const apiCall = useCallback(async (url: string, options?: RequestInit) => {
    setBannerError(null);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options?.headers as Record<string, string> | undefined),
    };
    if (tokenRef.current) {
      headers.Authorization = `Bearer ${tokenRef.current}`;
    }
    const res = await fetch(url, { ...options, headers });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401) {
      setPinModalOpen(true);
      throw new Error('Admin PIN required to perform this action.');
    }
    if (!res.ok) {
      throw new Error(String(data.error || `Request failed (${res.status})`));
    }
    return data;
  }, []);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (res.ok) {
        const data = (await res.json()) as AppState;
        setState(data);
      }
    } catch {
      // handled by SSE fallback
    }
  }, []);

  useEffect(() => {
    void fetchState();
    const es = new EventSource('/api/logs/stream');

    es.addEventListener('init', (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data) as { logs: LogEntry[]; state: AppState };
        if (Array.isArray(parsed.logs)) setLogs(parsed.logs);
        if (parsed.state) setState(parsed.state);
        setSseConnected(true);
      } catch {
        // ignore
      }
    });

    es.addEventListener('log', (evt) => {
      try {
        const entry = JSON.parse((evt as MessageEvent).data) as LogEntry;
        setLogs((prev) => {
          const next = [...prev, entry];
          return next.length > 1000 ? next.slice(-1000) : next;
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('state', (evt) => {
      try {
        const nextState = JSON.parse((evt as MessageEvent).data) as AppState;
        setState(nextState);
      } catch {
        // ignore
      }
    });

    es.onerror = () => {
      setSseConnected(false);
    };

    const poll = setInterval(() => {
      void fetchState();
    }, 5000);

    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [fetchState]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
      await fetchState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadZip = async () => {
    setBusyAction('download-zip');
    setBannerError(null);
    try {
      const headers: Record<string, string> = {};
      if (tokenRef.current) {
        headers.Authorization = `Bearer ${tokenRef.current}`;
      }
      const res = await fetch('/api/project/download-zip', { headers });
      if (res.status === 401) {
        setPinModalOpen(true);
        throw new Error('Admin PIN required to download the project ZIP.');
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cdx-glory-railway-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to download ZIP');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pinInput }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok) {
        setPinError(data.error || 'Invalid PIN');
        return;
      }
      if (data.token) {
        setAdminToken(data.token);
      }
      setPinModalOpen(false);
      setPinInput('');
    } catch {
      setPinError('Failed to verify PIN');
    }
  };

  const navItems: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'logs', label: 'Live Logs', icon: ScrollText },
    { id: 'admin', label: 'Admin Panel', icon: Settings },
    { id: 'railway', label: 'Railway Deploy', icon: Cloud },
  ];

  const tabTitles: Record<TabId, string> = {
    dashboard: 'Operations Dashboard',
    logs: 'Real-Time Engine Logs',
    admin: 'Admin & Squad Controls',
    railway: 'Railway Cloud Deployment',
  };

  return (
    <div className="app-canvas flex min-h-screen text-slate-900">
      {/* Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="flex h-16 items-center gap-3 border-b border-slate-200 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-blue-500 text-white shadow-sm shadow-indigo-200">
            <Shield className="h-5 w-5 stroke-[2.2]" />
          </div>
          <div>
            <div className="font-display text-base font-extrabold tracking-tight text-slate-900">CDX GLORY</div>
            <div className="text-[11px] font-medium text-slate-500">Command Console</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                  active
                    ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80'
                    : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-indigo-600' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="m-3.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs text-slate-600">
          <div className="flex items-center justify-between">
            <span className="font-medium">Engine</span>
            <span className={`font-mono-num font-semibold ${state?.bot.running ? 'text-emerald-600' : 'text-slate-500'}`}>
              {state?.bot.running ? 'RUNNING' : 'IDLE'}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="font-medium">Stream</span>
            <span className={`font-semibold ${sseConnected ? 'text-indigo-600' : 'text-amber-600'}`}>
              {sseConnected ? 'SSE Connected' : 'Polling'}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-2.5 text-sm">
            <span className="font-medium text-slate-500">CDX Control</span>
            <span className="text-slate-300">/</span>
            <h1 className="font-display text-base font-bold text-slate-900">{tabTitles[activeTab]}</h1>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleDownloadZip()}
              disabled={busyAction === 'download-zip'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-200 transition hover:bg-indigo-500 disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              {busyAction === 'download-zip' ? 'Preparing ZIP...' : 'Download ZIP'}
            </button>
            {state?.authRequired && !adminToken && (
              <button
                type="button"
                onClick={() => setPinModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 whitespace-nowrap"
              >
                <Lock className="h-3.5 w-3.5" />
                Unlock Admin
              </button>
            )}
            <div className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-mono-num font-semibold text-slate-800 sm:inline-flex">
              <Activity className={`h-3.5 w-3.5 ${state?.bot.running ? 'text-emerald-600' : 'text-indigo-600'}`} />
              <span>Glory: {state ? state.glory.total.toLocaleString() : '—'}</span>
            </div>
          </div>
        </header>

        {/* Mobile Nav Bar */}
        <div className="flex gap-1 border-b border-slate-200 bg-white px-2 py-2 md:hidden">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200'
                    : 'text-slate-500'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-indigo-600' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6 lg:p-7">
          {bannerError && (
            <div className="mb-5 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
              <span>{bannerError}</span>
              <button type="button" onClick={() => setBannerError(null)} className="text-red-500 hover:text-red-800">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {!state ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((k) => (
                <div key={k} className="surface-panel h-28 animate-pulse rounded-xl" />
              ))}
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardView
                  state={state}
                  busyAction={busyAction}
                  onStartBot={() => void runAction('start', () => apiCall('/api/bot/start', { method: 'POST' }).then(() => undefined))}
                  onStopBot={() => void runAction('stop', () => apiCall('/api/bot/stop', { method: 'POST' }).then(() => undefined))}
                  onRestartBot={() => void runAction('restart', () => apiCall('/api/bot/restart', { method: 'POST' }).then(() => undefined))}
                  onInstallPythonDeps={() => void runAction('pip', () => apiCall('/api/python/install-deps', { method: 'POST' }).then(() => undefined))}
                  onTogglePauseAccount={(uid) =>
                    void runAction(`pause-${uid}`, () => apiCall(`/api/accounts/${encodeURIComponent(uid)}/pause`, { method: 'POST' }).then(() => undefined))
                  }
                  onRefreshAccount={(uid) =>
                    void runAction(`refresh-${uid}`, () => apiCall(`/api/accounts/${encodeURIComponent(uid)}/refresh`, { method: 'POST' }).then(() => undefined))
                  }
                  onDeleteAccount={(uid) =>
                    void runAction(`del-${uid}`, () => apiCall(`/api/accounts/${encodeURIComponent(uid)}`, { method: 'DELETE' }).then(() => undefined))
                  }
                  onNavigate={setActiveTab}
                />
              )}

              {activeTab === 'logs' && (
                <LogsView
                  logs={logs}
                  connected={sseConnected}
                  onClearLogs={() =>
                    void runAction('clear-logs', async () => {
                      await apiCall('/api/logs/clear', { method: 'POST' });
                      setLogs([]);
                    })
                  }
                />
              )}

              {activeTab === 'admin' && (
                <AdminPanelView
                  state={state}
                  busyAction={busyAction}
                  onSaveConfig={(payload: Partial<BotConfigClient> & { discordWebhookUrl?: string }) =>
                    runAction('config', () =>
                      apiCall('/api/config', {
                        method: 'POST',
                        body: JSON.stringify(payload),
                      }).then(() => undefined)
                    )
                  }
                  onGenerateAccounts={(payload) =>
                    runAction('gen', () =>
                      apiCall('/api/accounts/generate', {
                        method: 'POST',
                        body: JSON.stringify(payload),
                      }).then(() => undefined)
                    )
                  }
                  onAddAccount={(payload) =>
                    runAction('add-acc', () =>
                      apiCall('/api/accounts', {
                        method: 'POST',
                        body: JSON.stringify(payload),
                      }).then(() => undefined)
                    )
                  }
                  onUpdateGlory={(glory) =>
                    runAction('glory', () =>
                      apiCall('/api/glory/update', {
                        method: 'POST',
                        body: JSON.stringify({ glory }),
                      }).then(() => undefined)
                    )
                  }
                  onResetClanState={() =>
                    runAction('clan-reset', () =>
                      apiCall('/api/clan/reset', {
                        method: 'POST',
                      }).then(() => undefined)
                    )
                  }
                />
              )}

              {activeTab === 'railway' && (
                <RailwayView
                  state={state}
                  downloadingZip={busyAction === 'download-zip'}
                  onDownloadZip={() => void handleDownloadZip()}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Optional Admin PIN Unlock Modal */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <form onSubmit={handlePinSubmit} className="surface-panel w-full max-w-sm rounded-2xl p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">Admin Unlock Required</h3>
              <button type="button" onClick={() => setPinModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-600">
              Enter the ADMIN_PIN configured in your environment variables to enable controls.
            </p>
            <input
              type="password"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Enter Admin PIN"
              autoFocus
              required
              className="mt-4 w-full rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
            {pinError && <p className="mt-2 text-xs font-medium text-red-600">{pinError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Unlock
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
