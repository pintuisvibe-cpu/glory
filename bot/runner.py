import asyncio
import json
import os
import signal
import sys
import threading
import time
from datetime import datetime
from typing import Any, Dict

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

CONFIG_FILE = os.path.join(CURRENT_DIR, "bot_config.json")
RUNTIME_STATE_FILE = os.path.join(CURRENT_DIR, "runtime_state.json")
COMMANDS_FILE = os.path.join(CURRENT_DIR, "commands.jsonl")

import app as bot_app


def _emit(kind: str, payload: Dict[str, Any]) -> None:
    try:
        line = f"__BOT_{kind}__" + json.dumps(payload, default=str)
        sys.stdout.write(line + "\n")
        sys.stdout.flush()
    except Exception:
        pass


def _load_config() -> Dict[str, Any]:
    defaults: Dict[str, Any] = {
        "playMode": "normal",
        "userGameUid": "",
        "teamBots": 4,
        "clanId": "",
        "autoJoinClan": False,
        "genNamePrefix": "CDX_",
        "defaultRegion": "BD",
        "startMatchInterval": 0.015,
        "newMatchDelay": 0.005,
        "matchSearchTimeout": 45.0,
        "maxConcurrentMatches": 0,
        "safePlayMode": True,
        "enableSpeedMovement": False,
        "enableHttpPing": True,
        "enableUdpSharding": True,
        "autoGenerateMissing": True,
    }
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    defaults.update(loaded)
        except Exception as e:
            _emit("LOG", {"ts": datetime.now().strftime("%H:%M:%S"), "level": "warning", "message": f"Config load fallback: {e}"})
    return defaults


def _apply_config(cfg: Dict[str, Any]) -> None:
    mode = str(cfg.get("playMode", "normal")).strip().lower()
    user_uid = str(cfg.get("userGameUid", "")).strip()
    if mode == "with_me" and user_uid.isdigit():
        bot_app.TEAM_BOTS = 3
        bot_app.USER_GAME_UID = user_uid
    else:
        requested_bots = int(cfg.get("teamBots", 4) or 4)
        bot_app.TEAM_BOTS = max(1, min(12, requested_bots))
        bot_app.USER_GAME_UID = ""

    clan_id = str(cfg.get("clanId", "")).strip()
    if bool(cfg.get("autoJoinClan")) and clan_id.isdigit():
        bot_app.CLAN_ID = clan_id
        bot_app.AUTO_JOIN_CLAN = True
    else:
        bot_app.CLAN_ID = clan_id if clan_id.isdigit() else ""
        bot_app.AUTO_JOIN_CLAN = False

    prefix = str(cfg.get("genNamePrefix", "CDX_") or "CDX_").strip()
    bot_app.GEN_NAME_PREFIX = prefix if prefix.endswith("_") else prefix + "_"
    bot_app.START_MATCH_INTERVAL = float(cfg.get("startMatchInterval", 0.015) or 0.015)
    bot_app.NEW_MATCH_DELAY = float(cfg.get("newMatchDelay", 0.005) or 0.005)
    bot_app.MATCH_SEARCH_TIMEOUT = float(cfg.get("matchSearchTimeout", 45.0) or 45.0)
    bot_app.MAX_CONCURRENT_MATCHES = int(cfg.get("maxConcurrentMatches", 0) or 0)
    bot_app.SAFE_PLAY_MODE = bool(cfg.get("safePlayMode", True))
    bot_app.ENABLE_SPEED_MOVEMENT = bool(cfg.get("enableSpeedMovement", False))
    bot_app.ENABLE_HTTP_PING = bool(cfg.get("enableHttpPing", True))
    if not (bot_app._IS_TERMUX or bot_app._IS_LOW_MEM):
        bot_app.ENABLE_UDP_SHARDING = bool(cfg.get("enableUdpSharding", True))


class WebBridgeState:
    def __init__(self):
        self.accounts: Dict[str, Dict[str, Any]] = {}
        self.account_workers: Dict[str, Any] = {}
        self.account_credentials: Dict[str, Any] = {}
        self.refresh_callbacks: Dict[str, Any] = {}
        self.auth_to_game_id: Dict[str, str] = {}
        self.game_to_auth_id: Dict[str, str] = {}
        self.logs = []
        self.paused_uids = set()
        self.writers: Dict[str, list] = {}
        self.total_matches_started = 0
        self.total_matches_completed = 0
        self.started_at = time.time()
        self._lock = threading.Lock()
        self._dirty = True

    def _resolve_key(self, uid: Any) -> str:
        s = str(uid)
        if s in self.accounts:
            return s
        mapped = self.auth_to_game_id.get(s)
        if mapped and mapped in self.accounts:
            return mapped
        return s

    def log(self, message: Any, level: str = "info") -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        msg_str = str(message)
        entry = {"ts": ts, "level": str(level or "info").lower(), "message": msg_str}
        with self._lock:
            self.logs.append(entry)
            if len(self.logs) > 500:
                self.logs = self.logs[-500:]
        _emit("LOG", entry)

    def register_account(self, uid: Any, nickname: str = "", region: str = "BD", level: int = 1, exp: int = 0, likes: int = 0, token: str = None, auth_uid: str = None) -> None:
        uid_str = str(uid)
        with self._lock:
            if auth_uid:
                self.auth_to_game_id[str(auth_uid)] = uid_str
                self.game_to_auth_id[uid_str] = str(auth_uid)
            existing = self.accounts.get(uid_str, {})
            self.accounts[uid_str] = {
                "uid": uid_str,
                "auth_uid": str(auth_uid or existing.get("auth_uid") or ""),
                "nickname": nickname or existing.get("nickname") or f"Player_{uid_str}",
                "region": region or existing.get("region") or "BD",
                "level": int(level or existing.get("level") or 1),
                "exp": int(exp or existing.get("exp") or 0),
                "likes": int(likes or existing.get("likes") or 0),
                "status": existing.get("status") or "CONNECTING",
                "active_matches": int(existing.get("active_matches") or 0),
                "matches_played": int(existing.get("matches_played") or 0),
                "paused": (uid_str in self.paused_uids) or (str(auth_uid) in self.paused_uids if auth_uid else False),
                "updated_at": time.time(),
            }
            self._dirty = True

    def update_status(self, uid: Any, status: str, active_matches: Any = None) -> None:
        with self._lock:
            key = self._resolve_key(uid)
            acc = self.accounts.setdefault(key, {
                "uid": key,
                "auth_uid": str(self.game_to_auth_id.get(key, "")),
                "nickname": f"Player_{key}",
                "region": "BD",
                "level": 1,
                "exp": 0,
                "likes": 0,
                "status": status,
                "active_matches": 0,
                "matches_played": 0,
                "paused": key in self.paused_uids,
                "updated_at": time.time(),
            })
            acc["status"] = str(status)
            if active_matches is not None:
                try:
                    acc["active_matches"] = int(active_matches)
                except Exception:
                    pass
            acc["paused"] = (key in self.paused_uids) or (str(acc.get("auth_uid", "")) in self.paused_uids)
            acc["updated_at"] = time.time()
            self._dirty = True

    def update_exp(self, uid: Any, exp: int, level: int = None) -> None:
        with self._lock:
            key = self._resolve_key(uid)
            if key in self.accounts:
                self.accounts[key]["exp"] = int(exp or 0)
                if level is not None:
                    self.accounts[key]["level"] = int(level)
                self.accounts[key]["updated_at"] = time.time()
                self._dirty = True

    def increment_match(self, uid: Any = None) -> None:
        with self._lock:
            self.total_matches_completed += 1
            if uid is not None:
                key = self._resolve_key(uid)
                if key in self.accounts:
                    self.accounts[key]["matches_played"] = int(self.accounts[key].get("matches_played", 0)) + 1
            self._dirty = True

    def increment_match_started(self, *a, **k) -> None:
        with self._lock:
            self.total_matches_started += 1
            self._dirty = True

    def set_paused(self, uid: Any, paused: bool) -> bool:
        s = str(uid)
        with self._lock:
            targets = {s}
            if s in self.auth_to_game_id:
                targets.add(self.auth_to_game_id[s])
            if s in self.game_to_auth_id:
                targets.add(self.game_to_auth_id[s])
            for t in targets:
                if paused:
                    self.paused_uids.add(t)
                else:
                    self.paused_uids.discard(t)
                if t in self.accounts:
                    self.accounts[t]["paused"] = paused
                    if paused:
                        self.accounts[t]["status"] = "PAUSED"
            self._dirty = True
        return paused

    def is_paused(self, uid: Any) -> bool:
        s = str(uid)
        if s in self.paused_uids:
            return True
        g = self.auth_to_game_id.get(s)
        if g and g in self.paused_uids:
            return True
        a = self.game_to_auth_id.get(s)
        if a and a in self.paused_uids:
            return True
        return False

    def toggle_pause(self, uid: Any) -> bool:
        currently = self.is_paused(uid)
        return self.set_paused(uid, not currently)

    def register_writer(self, uid: Any, writer: Any) -> None:
        s = str(uid)
        with self._lock:
            self.writers.setdefault(s, []).append(writer)

    def unregister_writer(self, uid: Any, writer: Any) -> None:
        s = str(uid)
        with self._lock:
            arr = self.writers.get(s, [])
            if writer in arr:
                arr.remove(writer)

    def close_writers_for_account(self, uid: Any) -> None:
        s = str(uid)
        with self._lock:
            arr = self.writers.pop(s, [])
        for w in arr:
            try:
                w.close()
            except Exception:
                pass

    def snapshot(self) -> Dict[str, Any]:
        with self._lock:
            self._dirty = False
            return {
                "running": True,
                "pid": os.getpid(),
                "started_at": self.started_at,
                "uptime_sec": int(time.time() - self.started_at),
                "glory": int(getattr(bot_app, "GLORY_COUNT", 0) or 0),
                "total_matches_started": self.total_matches_started,
                "total_matches_completed": self.total_matches_completed,
                "team_bots": int(getattr(bot_app, "TEAM_BOTS", 4) or 4),
                "user_game_uid": str(getattr(bot_app, "USER_GAME_UID", "") or ""),
                "clan_id": str(getattr(bot_app, "CLAN_ID", "") or ""),
                "auto_join_clan": bool(getattr(bot_app, "AUTO_JOIN_CLAN", False)),
                "accounts": list(self.accounts.values()),
                "paused_uids": sorted(list(self.paused_uids)),
                "updated_at": time.time(),
            }


def _write_runtime_state(snap: Dict[str, Any]) -> None:
    try:
        tmp = RUNTIME_STATE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(snap, f, indent=2)
        os.replace(tmp, RUNTIME_STATE_FILE)
    except Exception:
        pass


async def _run_headless() -> None:
    state = WebBridgeState()
    bot_app.set_bot_state(state)

    cfg = _load_config()
    _apply_config(cfg)

    state.log("CDX / JXE BR Rank Glory Engine initializing in headless Railway mode...", "info")
    if bot_app.USER_GAME_UID:
        state.log(f"[MODE] Play With Me: {bot_app.TEAM_BOTS} bots + Captain UID {bot_app.USER_GAME_UID}", "success")
    else:
        state.log(f"[MODE] Normal Squad: {bot_app.TEAM_BOTS} bots auto-squad", "success")

    if bot_app.AUTO_JOIN_CLAN and bot_app.CLAN_ID:
        state.log(f"[CLAN] Auto-join Clan {bot_app.CLAN_ID} enabled", "success")

    state.log(f"[GLORY] Counter resumed at {bot_app.GLORY_COUNT}", "info")

    accs = bot_app.load_accounts()
    if len(accs) < bot_app.TEAM_BOTS and bool(cfg.get("autoGenerateMissing", True)):
        need = bot_app.TEAM_BOTS - len(accs)
        state.log(f"[GEN] Found {len(accs)}/{bot_app.TEAM_BOTS} accounts — generating {need} guest accounts ({bot_app.GEN_NAME_PREFIX}xxxx)...", "info")
        try:
            gen = await bot_app.auto_generate_accounts(need)
            state.log(f"[GEN] Generated {gen}/{need} accounts successfully", "success")
        except Exception as e:
            state.log(f"[GEN] Auto-generation error: {e}", "warning")
        accs = bot_app.load_accounts()

    active_accs = accs[:bot_app.TEAM_BOTS]

    async def on_account_added(data: Dict[str, Any]) -> None:
        if data.get("token"):
            t = str(data["token"]).strip()
            task = asyncio.create_task(bot_app.account_loop_token(t))
            state.account_workers[t[:10]] = task
            state.log(f"[WORKER] Started token worker {t[:10]}...", "success")
        elif data.get("uid") and data.get("password"):
            u = str(data["uid"]).strip()
            p = str(data["password"]).strip()
            task = asyncio.create_task(bot_app.account_loop_guest(u, p))
            state.account_workers[u] = task
            state.log(f"[WORKER] Started guest worker {u}", "success")

    async def on_refresh_account(uid: str) -> None:
        await bot_app.refresh_account_profile(uid)

    state.refresh_callbacks["on_account_added"] = on_account_added
    state.refresh_callbacks["on_refresh_account"] = on_refresh_account

    if not active_accs:
        state.log("No accounts loaded. Use Admin Panel -> Guest Generator or Add Account.", "warning")

    for acc in active_accs:
        if acc.get("token"):
            tok = str(acc["token"])
            state.account_workers[tok[:10]] = asyncio.create_task(bot_app.account_loop_token(tok))
        elif acc.get("uid") and acc.get("password"):
            u = str(acc["uid"])
            state.account_workers[u] = asyncio.create_task(bot_app.account_loop_guest(u, acc["password"]))

    stop_event = asyncio.Event()

    def _handle_sig(*_args):
        stop_event.set()

    try:
        signal.signal(signal.SIGTERM, _handle_sig)
        signal.signal(signal.SIGINT, _handle_sig)
    except Exception:
        pass

    async def _command_and_state_loop() -> None:
        last_push = 0.0
        while not stop_event.is_set():
            # Process pending commands from Express server
            if os.path.exists(COMMANDS_FILE):
                lines = []
                try:
                    tmp_cmd = COMMANDS_FILE + ".proc"
                    os.replace(COMMANDS_FILE, tmp_cmd)
                    with open(tmp_cmd, "r", encoding="utf-8") as cf:
                        lines = [ln.strip() for ln in cf if ln.strip()]
                    os.remove(tmp_cmd)
                except Exception:
                    lines = []
                for ln in lines:
                    try:
                        cmd = json.loads(ln)
                        action = cmd.get("action")
                        uid = str(cmd.get("uid") or "")
                        if action == "pause" and uid:
                            state.set_paused(uid, True)
                            state.log(f"[CTRL] Paused account {uid}", "warning")
                        elif action == "resume" and uid:
                            state.set_paused(uid, False)
                            state.log(f"[CTRL] Resumed account {uid}", "success")
                        elif action == "toggle_pause" and uid:
                            now_p = state.toggle_pause(uid)
                            state.log(f"[CTRL] Account {uid} {'PAUSED' if now_p else 'RESUMED'}", "info")
                        elif action == "refresh" and uid:
                            state.log(f"[CTRL] Refreshing profile for {uid}...", "info")
                            asyncio.create_task(bot_app.refresh_account_profile(uid))
                        elif action == "add_account" and isinstance(cmd.get("account"), dict):
                            await on_account_added(cmd["account"])
                        elif action == "remove_account" and uid:
                            w = state.account_workers.pop(uid, None) or state.account_workers.pop(state.game_to_auth_id.get(uid, ""), None)
                            if w and not w.done():
                                w.cancel()
                            state.accounts.pop(uid, None)
                            state.log(f"[CTRL] Stopped worker for {uid}", "warning")
                        elif action == "reload_config":
                            new_cfg = _load_config()
                            _apply_config(new_cfg)
                            state.log("[CTRL] Reloaded live configuration", "info")
                    except Exception as ce:
                        state.log(f"[CTRL] Command error: {ce}", "error")

            now = time.time()
            if state._dirty or (now - last_push >= 1.5):
                snap = state.snapshot()
                _write_runtime_state(snap)
                _emit("STATE", snap)
                last_push = now

            await asyncio.sleep(0.5)

    loop_task = asyncio.create_task(_command_and_state_loop())
    await stop_event.wait()

    state.log("Shutdown signal received — stopping workers cleanly...", "warning")
    loop_task.cancel()
    for t in list(state.account_workers.values()):
        if not t.done():
            t.cancel()
    if state.account_workers:
        await asyncio.gather(*state.account_workers.values(), return_exceptions=True)

    final_snap = state.snapshot()
    final_snap["running"] = False
    _write_runtime_state(final_snap)
    _emit("STATE", final_snap)
    state.log("Bot engine stopped.", "info")


if __name__ == "__main__":
    try:
        asyncio.run(_run_headless())
    except KeyboardInterrupt:
        pass
