import { CheckCircle2, Cloud, Copy, Download, FileCode2, Terminal } from 'lucide-react';
import { useState } from 'react';
import type { AppState } from '../types';

interface RailwayViewProps {
  state: AppState;
  downloadingZip?: boolean;
  onDownloadZip?: () => void;
}

const DOCKERFILE_PREVIEW = `FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip python3-venv ca-certificates
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY bot/requirements.txt ./bot/requirements.txt
RUN pip install --no-cache-dir -r ./bot/requirements.txt
COPY package*.json ./
RUN npm install --include=dev
COPY . .
RUN npm run build
CMD ["npm", "start"]`;

export function RailwayView({ state, downloadingZip, onDownloadZip }: RailwayViewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  return (
    <div className="space-y-6">
      <div className="surface-panel rounded-xl p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">Railway Direct Deployment Package</h2>
            <p className="mt-1 text-xs text-slate-500">
              Pre-configured with Dockerfile, railway.json, Procfile, and both Node 22 + Python 3.11 runtimes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {onDownloadZip && (
              <button
                type="button"
                onClick={onDownloadZip}
                disabled={downloadingZip}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-200 transition hover:bg-indigo-500 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                {downloadingZip ? 'Preparing ZIP...' : 'Download Railway ZIP'}
              </button>
            )}
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                state.railway.detected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-indigo-200 bg-indigo-50 text-indigo-700'
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              {state.railway.detected ? `Running on Railway (${state.railway.environment || 'prod'})` : 'Ready for Railway Deploy'}
            </span>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-indigo-600">
              <CheckCircle2 className="h-4 w-4" />
              Step 1: Push Project
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
              Push this workspace to GitHub and connect it to Railway, or execute <span className="font-mono-num font-semibold text-slate-900">railway up</span> directly from Railway CLI.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-600">
              <CheckCircle2 className="h-4 w-4" />
              Step 2: Auto-Build Container
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
              Railway reads <span className="font-mono-num font-semibold text-slate-900">railway.json</span>, provisions Node + Python venv, installs <span className="font-mono-num font-semibold text-slate-900">bot/requirements.txt</span>, and runs <span className="font-mono-num font-semibold text-slate-900">npm start</span>.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-600">
              <CheckCircle2 className="h-4 w-4" />
              Step 3: Zero-Code Control
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
              Open your public Railway URL to start bots, configure Clan/User UID, generate guest accounts, and watch real-time logs.
            </p>
          </div>
        </div>
      </div>

      {/* Environment & Runtime Matrix */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="surface-panel rounded-xl p-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3.5">
            <h3 className="font-display text-base font-bold text-slate-900">Included Railway Files & Variables</h3>
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-indigo-600">
              <FileCode2 className="h-4 w-4" />
            </div>
          </div>

          <div className="mt-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <span className="font-mono-num font-semibold text-slate-900">Dockerfile</span>
              <span className="font-medium text-emerald-700">Node 22 + Python 3.11 + /opt/venv</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <span className="font-mono-num font-semibold text-slate-900">railway.json</span>
              <span className="text-slate-600">Healthcheck: /api/health · Restart ON_FAILURE</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <span className="font-mono-num font-semibold text-slate-900">bot/runner.py</span>
              <span className="text-slate-600">Headless non-interactive bridge for app.py</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <span className="font-mono-num font-semibold text-slate-900">ADMIN_PIN</span>
              <span className="text-slate-600">Optional Railway Variable to lock Admin Panel</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <span className="font-mono-num font-semibold text-slate-900">DISCORD_WEBHOOK_URL</span>
              <span className="text-slate-600">Optional Railway Variable or set in Admin Panel</span>
            </div>
          </div>
        </div>

        <div className="surface-panel rounded-xl p-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3.5">
            <h3 className="font-display text-base font-bold text-slate-900">Dockerfile Summary</h3>
            <button
              type="button"
              onClick={() => copyText('docker', DOCKERFILE_PREVIEW)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Copy className="h-3.5 w-3.5 text-indigo-600" />
              {copiedKey === 'docker' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono-num text-[11px] leading-relaxed text-slate-800">
            {DOCKERFILE_PREVIEW}
          </pre>
          <div className="mt-3.5 flex items-center gap-2 text-xs text-slate-600">
            <Terminal className="h-3.5 w-3.5 text-indigo-600" />
            <span>
              Runtime Check: Python {state.pythonEnv?.pythonVersion || 'N/A'} · Modules{' '}
              {state.pythonEnv?.depsReady ? 'Ready' : `Pending (${state.pythonEnv?.missingModules.join(', ') || 'check'})`}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
