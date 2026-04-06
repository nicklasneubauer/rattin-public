import path from "path";
import crypto from "crypto";
import { BoundedMap } from "../cache/bounded-map.js";
import { registerCache } from "../cache/torrent-caches.js";
import { downloadDir, transcodeDir, dataDir } from "../storage/paths.js";
import { JsonStore } from "../storage/store.js";
import { WatchHistory } from "../storage/watch-history.js";
import { SavedList } from "../storage/saved-list.js";
import type { WatchRecord } from "../storage/watch-history.js";
import type { SavedItem } from "../storage/saved-list.js";
import type { Request, Response, NextFunction } from "express";
import type {
  CompletedFile, StreamEntry, ActiveTranscode,
  AvailEntry, IntroEntry, ProbeResult, RCSession, SeekEntry,
  LogLevel, ServerContext,
} from "../types.js";

export function createContext(): ServerContext {
  const DOWNLOAD_PATH = downloadDir();
  const TRANSCODE_PATH = transcodeDir();

  const durationCache = new Map<string, number>(); // "infoHash:fileIndex" -> seconds
  const seekIndexCache = new BoundedMap<SeekEntry[]>(20); // "infoHash:fileIndex" -> [{ time, offset }, ...]
  const seekIndexPending = new Set<string>(); // jobKeys currently being indexed (prevents duplicate attempts)
  const activeFiles = new Map<string, Set<number>>(); // "infoHash" -> Set of fileIndex
  const completedFiles = new Map<string, CompletedFile>(); // "infoHash:fileIndex" -> { path, size, name }
  const streamTracker = new Map<string, StreamEntry>(); // infoHash -> { count, idleTimer }
  const activeTranscodes = new Map<string, ActiveTranscode>(); // "infoHash:fileIndex" -> { ffmpeg, torrentStream, cleanup() }
  const availabilityCache = new Map<string, AvailEntry>(); // "title:year" -> { available: bool, ts: number }
  const AVAIL_TTL = 2 * 60 * 60 * 1000; // 2 hours

  registerCache("durationCache", durationCache as Map<string, unknown>, "hash:index");
  registerCache("seekIndexCache", seekIndexCache as unknown as Map<string, unknown>, "hash:index");
  registerCache("seekIndexPending", seekIndexPending, "hash:index");
  registerCache("activeFiles", activeFiles as Map<string, unknown>, "hash");

  const introCache = new BoundedMap<IntroEntry>(100); // "tmdbId:season" -> { intro_start, intro_end, source }

  const probeCache = new BoundedMap<ProbeResult>(50); // filePath -> result
  registerCache("probeCache", probeCache as unknown as Map<string, unknown>, "path");

  // ── Persistent storage ──────────────────────────────────────────────
  const profileDir = dataDir();
  const watchHistoryStore = new JsonStore<WatchRecord>(path.join(profileDir, "watch-history.json"));
  const watchHistory = new WatchHistory(watchHistoryStore);
  const savedListStore = new JsonStore<SavedItem>(path.join(profileDir, "saved-list.json"));
  const savedList = new SavedList(savedListStore);

  // Stable token generated once per server start. After the PC passes nginx
  // basic auth once, the app sets a 30-day cookie with this token. Nginx's
  // auth_request accepts the cookie on subsequent requests, skipping the
  // basic auth prompt.
  const pcAuthToken = crypto.randomBytes(16).toString("hex");

  // ── Remote Control sessions ──────────────────────────────────────────
  const rcSessions = new Map<string, RCSession>(); // sessionId -> { playerClient, remoteClients, playbackState, lastActivity }

  // Expire sessions after 24h of inactivity
  const _rcExpiry = setInterval(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const [id, s] of rcSessions) {
      if (s.lastActivity < cutoff) {
        if (s.playerClient) s.playerClient.end();
        for (const c of s.remoteClients) c.end();
        rcSessions.delete(id);
        log("info", "RC session expired", { sessionId: id });
      }
    }
  }, 60 * 1000);
  if (_rcExpiry.unref) _rcExpiry.unref();

  function log(level: LogLevel, msg: string, data?: unknown): void {
    const ts = new Date().toISOString().slice(11, 23);
    const prefix = ({ info: "INFO", warn: "WARN", err: " ERR" } as Record<string, string>)[level] || level;
    const extra = data ? " " + JSON.stringify(data) : "";
    console.log(`[${ts}] ${prefix}  ${msg}${extra}`);
  }

  return {
    DOWNLOAD_PATH, TRANSCODE_PATH,
    durationCache, seekIndexCache, seekIndexPending,
    activeFiles, completedFiles, streamTracker, activeTranscodes,
    availabilityCache, AVAIL_TTL, introCache, probeCache, pcAuthToken,
    rcSessions, watchHistory, savedList,
    log,
  };
}
