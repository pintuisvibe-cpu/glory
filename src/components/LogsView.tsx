import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, Search, Trash2 } from 'lucide-react';
import type { LogEntry, LogLevel } from '../types';

interface LogsViewProps {
  logs: LogEntry[];
  connected: boolean;
  onClearLogs: () => void;
}

function levelColor(level: LogLevel): string {
  switch (level) {
    case 'success':
      return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    case 'warning':
      return 'text-amber-700 bg-amber-50 border-amber-200';
    case 'error':
      return 'text-red-700 bg-red-50 border-red-200';
    default:
      return 'text-indigo-700 bg-indigo-50 border-indigo-200';
  }
}

export function LogsView({ logs, connected, onClearLogs }: LogsViewProps) {
  const [levelFilter, setLevelFilter] = useState<'ALL' | LogLevel>('ALL');
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [frozen, setFrozen] = useState(false);
  const [snapshotLogs, setSnapshotLogs] = useState<LogEntry[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const displayedSource = frozen ? snapshotLogs : logs;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return displayedSource.filter((entry) => {
      if (levelFilter !== 'ALL' && entry.level !== levelFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q) ||
        entry.ts.toLowerCase().includes(q)
      );
    });
  }, [displayedSource, levelFilter, search]);

  useEffect(() => {
    if (autoScroll && !frozen && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [filtered.length, autoScroll, frozen]);

  const toggleFreeze = () => {
    if (!frozen) {
      setSnapshotLogs(logs);
      setFrozen(true);
    } else {
      setFrozen(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="surface-panel flex flex-col gap-3 rounded-xl p-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900">Live Engine & Generator Logs</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Stream:{' '}
            <span className={`font-semibold ${connected ? 'text-emerald-600' : 'text-amber-600'}`}>
              {connected ? 'Connected (SSE)' : 'Reconnecting'}
            </span>{' '}
            · <span className="font-mono-num font-semibold text-slate-700">{filtered.length}</span> visible lines
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs..."
              className="w-48 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8.5 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-1 text-xs">
            {(['ALL', 'success', 'info', 'warning', 'error'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={`rounded-md px-2.5 py-1 font-semibold capitalize transition ${
                  levelFilter === lvl
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              autoScroll
                ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            Auto-Scroll: {autoScroll ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={toggleFreeze}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {frozen ? <Play className="h-3.5 w-3.5 text-emerald-600" /> : <Pause className="h-3.5 w-3.5" />}
            {frozen ? 'Resume View' : 'Freeze View'}
          </button>

          <a
            href="/api/logs/download"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </a>

          <button
            type="button"
            onClick={onClearLogs}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="surface-panel h-[64vh] min-h-[440px] overflow-y-auto rounded-xl bg-slate-50/70 p-4 font-mono-num text-xs leading-relaxed"
      >
        {filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-slate-500">
            <p className="text-sm font-semibold text-slate-700">No log entries match your current filter</p>
            <p className="mt-1 text-xs">Start the bot engine or run Guest Generation to view live telemetry.</p>
          </div>
        ) : (
          <div className="space-y-1">
            {filtered.map((entry) => (
              <div key={entry.id} className="flex items-start gap-2.5 rounded-lg px-2.5 py-1.5 transition hover:bg-white">
                <span className="shrink-0 text-slate-400">[{entry.ts}]</span>
                <span className="w-20 shrink-0 font-semibold uppercase text-slate-500">{entry.source}</span>
                <span className={`w-18 shrink-0 rounded border px-1.5 py-0.2 text-center text-[10px] font-bold uppercase ${levelColor(entry.level)}`}>
                  {entry.level}
                </span>
                <span className="min-w-0 flex-1 break-words text-slate-800">{entry.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
