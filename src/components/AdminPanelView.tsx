import { useEffect, useState } from 'react';
import { Check, Plus, RefreshCw, Save, Sparkles, Trophy, UserPlus } from 'lucide-react';
import type { AppState, BotConfigClient } from '../types';

interface AdminPanelViewProps {
  state: AppState;
  busyAction: string | null;
  onSaveConfig: (payload: Partial<BotConfigClient> & { discordWebhookUrl?: string }) => Promise<void>;
  onGenerateAccounts: (payload: { count: number; region: string; prefix: string; active: boolean }) => Promise<void>;
  onAddAccount: (payload: { uid?: string; password?: string; token?: string; name?: string; region?: string }) => Promise<void>;
  onUpdateGlory: (glory: number) => Promise<void>;
  onResetClanState: () => Promise<void>;
}

const REGIONS = ['BD', 'IND', 'PK', 'SG', 'ID', 'ME', 'VN', 'TH', 'TW', 'LK', 'BR', 'NA', 'US', 'SAC', 'EUROPE', 'CIS'];

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (val: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
    >
      <span>{label}</span>
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
          checked ? 'bg-indigo-600' : 'bg-slate-300'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition ${
            checked ? 'translate-x-4.5' : 'translate-x-1'
          }`}
        />
      </span>
    </button>
  );
}

export function AdminPanelView({
  state,
  busyAction,
  onSaveConfig,
  onGenerateAccounts,
  onAddAccount,
  onUpdateGlory,
  onResetClanState,
}: AdminPanelViewProps) {
  const [cfg, setCfg] = useState<BotConfigClient>(state.config);
  const [webhookInput, setWebhookInput] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  // Generator form
  const [genCount, setGenCount] = useState(4);
  const [genRegion, setGenRegion] = useState(state.config.defaultRegion || 'BD');
  const [genPrefix, setGenPrefix] = useState(state.config.genNamePrefix.replace(/_+$/, '') || 'CDX');
  const [genActive, setGenActive] = useState(true);

  // Manual account form
  const [addTab, setAddTab] = useState<'guest' | 'token'>('guest');
  const [manualUid, setManualUid] = useState('');
  const [manualPassword, setManualPassword] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualRegion, setManualRegion] = useState(state.config.defaultRegion || 'BD');

  // Maintenance
  const [gloryInput, setGloryInput] = useState(String(state.glory.total));

  useEffect(() => {
    setCfg(state.config);
  }, [state.config]);

  useEffect(() => {
    setGloryInput(String(state.glory.total));
  }, [state.glory.total]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Partial<BotConfigClient> & { discordWebhookUrl?: string } = { ...cfg };
    if (webhookInput.trim()) {
      payload.discordWebhookUrl = webhookInput.trim();
    }
    await onSaveConfig(payload);
    setWebhookInput('');
    setSavedNotice('Settings saved and applied.');
    setTimeout(() => setSavedNotice(''), 3000);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    await onGenerateAccounts({
      count: genCount,
      region: genRegion,
      prefix: genPrefix,
      active: genActive,
    });
  };

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addTab === 'guest') {
      await onAddAccount({
        uid: manualUid.trim(),
        password: manualPassword.trim(),
        name: manualName.trim(),
        region: manualRegion,
      });
      setManualUid('');
      setManualPassword('');
      setManualName('');
    } else {
      await onAddAccount({
        token: manualToken.trim(),
        name: manualName.trim(),
        region: manualRegion,
      });
      setManualToken('');
      setManualName('');
    }
  };

  const inputCls =
    'mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none';

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* Main Configuration Form */}
      <form onSubmit={handleSave} className="surface-panel space-y-6 rounded-xl p-6 xl:col-span-7">
        <div className="flex items-center justify-between border-b border-slate-200 pb-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">Squad, Match & Engine Configuration</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Control Play Mode, Clan ID, timeouts, and engine flags without editing code.
            </p>
          </div>
          {savedNotice && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
              <Check className="h-3.5 w-3.5" />
              {savedNotice}
            </span>
          )}
        </div>

        {/* Play Mode */}
        <div className="space-y-2.5">
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
            Squad Play Mode
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setCfg({ ...cfg, playMode: 'normal', teamBots: 4 })}
              className={`rounded-xl border p-4 text-left transition ${
                cfg.playMode === 'normal'
                  ? 'border-indigo-400 bg-indigo-50/80 text-indigo-950 ring-1 ring-indigo-200'
                  : 'border-slate-200 bg-slate-50/60 text-slate-600 hover:border-slate-300'
              }`}
            >
              <div className="text-sm font-bold">Normal Squad (4 Bots)</div>
              <div className="mt-1 text-xs opacity-80">4 bots group together automatically for BR Ranked glory.</div>
            </button>
            <button
              type="button"
              onClick={() => setCfg({ ...cfg, playMode: 'with_me', teamBots: 3 })}
              className={`rounded-xl border p-4 text-left transition ${
                cfg.playMode === 'with_me'
                  ? 'border-indigo-400 bg-indigo-50/80 text-indigo-950 ring-1 ring-indigo-200'
                  : 'border-slate-200 bg-slate-50/60 text-slate-600 hover:border-slate-300'
              }`}
            >
              <div className="text-sm font-bold">Play With Me (3 Bots + You)</div>
              <div className="mt-1 text-xs opacity-80">3 bots auto-accept your friend request & invite your UID.</div>
            </button>
          </div>
        </div>

        {cfg.playMode === 'with_me' && (
          <div>
            <label className="block text-xs font-semibold text-slate-700">Your Game UID (Captain)</label>
            <input
              type="text"
              value={cfg.userGameUid}
              onChange={(e) => setCfg({ ...cfg, userGameUid: e.target.value.replace(/\D/g, '') })}
              placeholder="Enter numeric Free Fire UID"
              required
              className={`${inputCls} font-mono-num`}
            />
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Clan UID (Optional)</label>
            <input
              type="text"
              value={cfg.clanId}
              onChange={(e) => setCfg({ ...cfg, clanId: e.target.value.replace(/\D/g, '') })}
              placeholder="Leave empty to skip clan auto-join"
              className={`${inputCls} font-mono-num`}
            />
          </div>
          <div className="flex items-end">
            <ToggleSwitch
              checked={cfg.autoJoinClan}
              onChange={(val) => setCfg({ ...cfg, autoJoinClan: val })}
              label="Auto-join Clan on login"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Bot Name Prefix</label>
            <input
              type="text"
              value={cfg.genNamePrefix}
              onChange={(e) => setCfg({ ...cfg, genNamePrefix: e.target.value })}
              placeholder="CDX_"
              className={`${inputCls} font-mono-num`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Default Region</label>
            <select
              value={cfg.defaultRegion}
              onChange={(e) => setCfg({ ...cfg, defaultRegion: e.target.value })}
              className={inputCls}
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Team Bot Count</label>
            <input
              type="number"
              min={1}
              max={12}
              disabled={cfg.playMode === 'with_me'}
              value={cfg.playMode === 'with_me' ? 3 : cfg.teamBots}
              onChange={(e) => setCfg({ ...cfg, teamBots: Number(e.target.value) || 4 })}
              className={`${inputCls} font-mono-num disabled:opacity-45`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Search Timeout (sec)</label>
            <input
              type="number"
              min={15}
              max={180}
              value={cfg.matchSearchTimeout}
              onChange={(e) => setCfg({ ...cfg, matchSearchTimeout: Number(e.target.value) || 45 })}
              className={`${inputCls} font-mono-num`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Match Delay (sec)</label>
            <input
              type="number"
              step="0.005"
              min={0}
              max={60}
              value={cfg.newMatchDelay}
              onChange={(e) => setCfg({ ...cfg, newMatchDelay: Number(e.target.value) })}
              className={`${inputCls} font-mono-num`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Max Concurrent Matches</label>
            <input
              type="number"
              min={0}
              max={50}
              value={cfg.maxConcurrentMatches}
              onChange={(e) => setCfg({ ...cfg, maxConcurrentMatches: Number(e.target.value) || 0 })}
              className={`${inputCls} font-mono-num`}
            />
          </div>
        </div>

        {/* Toggles */}
        <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-5 sm:grid-cols-2">
          {[
            { key: 'safePlayMode', label: 'Safe Play Jitter Mode' },
            { key: 'enableSpeedMovement', label: 'In-Match Movement Packets' },
            { key: 'enableHttpPing', label: 'HTTP Ping Keepalive' },
            { key: 'enableUdpSharding', label: 'Multiprocess UDP Sharding' },
            { key: 'autoGenerateMissing', label: 'Auto-Generate Missing Bots' },
            { key: 'discordNotifyGlory', label: 'Send Glory Alerts to Discord' },
          ].map((item) => (
            <ToggleSwitch
              key={item.key}
              checked={Boolean(cfg[item.key as keyof BotConfigClient])}
              onChange={(val) => setCfg({ ...cfg, [item.key]: val })}
              label={item.label}
            />
          ))}
        </div>

        {/* Discord Webhook */}
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Discord Webhook URL (Server-Side Secret)
          </label>
          <input
            type="password"
            value={webhookInput}
            onChange={(e) => setWebhookInput(e.target.value)}
            placeholder={
              cfg.hasDiscordWebhook
                ? `Configured (${cfg.discordWebhookMasked}) — enter new URL to replace`
                : 'https://discord.com/api/webhooks/...'
            }
            className={inputCls}
          />
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
          <button
            type="submit"
            disabled={busyAction !== null}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-200 transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {busyAction === 'config' ? 'Saving...' : 'Save & Apply Configuration'}
          </button>
        </div>
      </form>

      {/* Right Column */}
      <div className="space-y-6 xl:col-span-5">
        {/* Guest Generator */}
        <form onSubmit={handleGenerate} className="surface-panel space-y-4 rounded-xl p-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3.5">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">Guest Account Generator</h3>
              <p className="mt-0.5 text-xs text-slate-500">Runs guest_generator.py & adds accounts automatically.</p>
            </div>
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-indigo-600">
              <Sparkles className="h-4 w-4" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Count</label>
              <input
                type="number"
                min={1}
                max={20}
                value={genCount}
                onChange={(e) => setGenCount(Number(e.target.value) || 4)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono-num text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Region</label>
              <select
                value={genRegion}
                onChange={(e) => setGenRegion(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
              >
                {REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Prefix</label>
              <input
                type="text"
                value={genPrefix}
                onChange={(e) => setGenPrefix(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono-num text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <ToggleSwitch
            checked={genActive}
            onChange={setGenActive}
            label="Active Initialization (GetLoginData + NewbieChoice)"
          />

          <button
            type="submit"
            disabled={state.bot.generating || busyAction !== null}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-emerald-200 transition hover:bg-emerald-500 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {state.bot.generating ? 'Generating Accounts (Check Live Logs)...' : `Generate ${genCount} Guest Account(s)`}
          </button>
        </form>

        {/* Manual Account Entry */}
        <form onSubmit={handleManualAdd} className="surface-panel space-y-4 rounded-xl p-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3.5">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">Add Account Manually</h3>
              <p className="mt-0.5 text-xs text-slate-500">Append UID/Password or Access Token to accounts.json.</p>
            </div>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-2 text-blue-600">
              <UserPlus className="h-4 w-4" />
            </div>
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-1 text-xs">
            <button
              type="button"
              onClick={() => setAddTab('guest')}
              className={`rounded-md px-3 py-1.5 font-semibold transition ${
                addTab === 'guest' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
              }`}
            >
              Guest UID + Password
            </button>
            <button
              type="button"
              onClick={() => setAddTab('token')}
              className={`rounded-md px-3 py-1.5 font-semibold transition ${
                addTab === 'token' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
              }`}
            >
              Access Token
            </button>
          </div>

          {addTab === 'guest' ? (
            <div className="space-y-3">
              <input
                type="text"
                value={manualUid}
                onChange={(e) => setManualUid(e.target.value.replace(/\D/g, ''))}
                placeholder="Guest UID (numeric)"
                required
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono-num text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
              <input
                type="text"
                value={manualPassword}
                onChange={(e) => setManualPassword(e.target.value)}
                placeholder="Guest Password"
                required
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono-num text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>
          ) : (
            <textarea
              rows={3}
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              placeholder="Paste Garena access_token..."
              required
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono-num text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          )}

          <div className="grid grid-cols-2 gap-3">
            <input
              type="text"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="Nickname (optional)"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
            <select
              value={manualRegion}
              onChange={(e) => setManualRegion(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={busyAction !== null}
            className="w-full rounded-xl border border-slate-200 bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            Add Account to Squad
          </button>
        </form>

        {/* State Maintenance */}
        <div className="surface-panel space-y-4 rounded-xl p-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3.5">
            <h3 className="font-display text-base font-bold text-slate-900">Glory & Clan State</h3>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-600">
              <Trophy className="h-4 w-4" />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="number"
              min={0}
              value={gloryInput}
              onChange={(e) => setGloryInput(e.target.value)}
              className="w-32 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono-num text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void onUpdateGlory(Number(gloryInput) || 0)}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              Set Glory
            </button>
            <button
              type="button"
              onClick={() => void onUpdateGlory(0)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
            >
              Reset to 0
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 pt-3.5">
            <div className="text-xs text-slate-500">
              Clan State: <span className="font-mono-num font-semibold text-slate-800">{state.clan.joinedCount}</span> joined UIDs saved
            </div>
            <button
              type="button"
              onClick={() => void onResetClanState()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5 text-indigo-600" />
              Reset Clan State
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
