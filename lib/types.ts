// lib/types.ts
// Shared type definitions for the Rattin backend.

import type { ChildProcess } from "child_process";
import type { Request, Response, NextFunction } from "express";
import type { Readable } from "stream";
import type { WatchHistory } from "./storage/watch-history.js";
import type { SavedList } from "./storage/saved-list.js";

// ── Log ───────────────────────────────────────────────────────────────

export type LogLevel = "info" | "warn" | "err";
export type LogFn = (level: LogLevel, msg: string, data?: unknown) => void;

// ── Seek Index ────────────────────────────────────────────────────────

export interface SeekEntry {
  time: number;
  offset: number;
}

// ── Transcode ─────────────────────────────────────────────────────────

export interface TranscodeJob {
  outputPath: string;
  done: boolean;
  error: string | null;
  process: ChildProcess | null;
}

export interface ProbeResult {
  valid: boolean;
  format?: string;
  streams?: number;
  duration?: number;
  videoCodec?: string;
  audioCodec?: string;
  reason?: string;
}

export interface TranscodeArgs {
  input: string;
  useStdin: boolean;
  seekTo: number;
  audioStreamIdx: number | null;
  videoCodec: string | undefined;
  needsDownscale: boolean;
  isRetry: boolean;
}

export interface LiveTranscodeOpts {
  inputPath: string;
  useStdin: boolean;
  createInputStream?: () => Readable;
  seekTo: number;
  audioStreamIdx: number | null;
  streamKey: string | null;
}

export interface ActiveTranscode {
  ffmpeg: ChildProcess;
  torrentStream: Readable | null;
  cleanup: () => void;
}

// ── Completed Files ───────────────────────────────────────────────────

export interface CompletedFile {
  path: string;
  size: number;
  name: string;
}

// ── Stream Tracker ────────────────────────────────────────────────────

export interface StreamEntry {
  count: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

// ── Availability Cache ────────────────────────────────────────────────

export interface AvailEntry {
  available: boolean;
  ts: number;
}

// ── Intro Detection ───────────────────────────────────────────────────

export interface IntroEntry {
  intro_start: number;
  intro_end: number;
  source?: string;
}

export interface CrossCorrelationResult {
  offsetA: number;
  offsetB: number;
  duration: number;
  score: number;
}

export interface FingerprintResult {
  fingerprint: number[];
  duration: number;
}

// ── Remote Control ────────────────────────────────────────────────────

export interface RCClient {
  end(): void;
}

export interface RCSession {
  playerClient: RCClient | null;
  remoteClients: RCClient[];
  playbackState: PlaybackState | null;
  lastActivity: number;
  authToken?: string;
}

// ── Playback State (shared between frontend and backend RC) ──────────

export interface PlaybackState {
  playing?: boolean;
  currentTime?: number;
  duration?: number;
  title?: string;
  poster?: string;
  volume?: number;
  muted?: boolean;
}

export interface SubTrack {
  index: number;
  label: string;
  language?: string;
}

export interface AudioTrack {
  index: number;
  label: string;
  language?: string;
}

export interface ActiveStream {
  infoHash: string;
  fileIndex: number;
  name: string;
}

// ── Torrent Search / Scoring ──────────────────────────────────────────

export interface TorrentResult {
  name: string;
  seeders: number;
  leechers?: number;
  size?: number;
  magnet?: string;
  hash?: string;
  provider?: string;
}

export interface ScoredTorrent extends TorrentResult {
  score: number;
  tags: string[];
}

// ── Cache ─────────────────────────────────────────────────────────────

export interface StaleResult<T> {
  value: T | undefined;
  stale: boolean;
}

export interface CacheStats {
  entries: number;
  maxEntries: number;
}

// ── Torrent Caches Registry ───────────────────────────────────────────

export type CacheKeyStyle = "hash:index" | "hash" | "path";

export interface CacheRegistration {
  name: string;
  map: Map<string, unknown> | Set<string>;
  keyStyle: CacheKeyStyle;
}

// ── Idle Tracker ──────────────────────────────────────────────────────

export interface IdleTrackerOpts {
  onSoftIdle?: () => void;
  onHardIdle?: () => void;
  logFn?: LogFn;
}

export interface IdleTracker {
  touch(): void;
  idleDuration(): number;
  check(): void;
  start(): void;
  stop(): void;
  middleware(req: Request, res: Response, next: NextFunction): void;
}

// ── Server Context ────────────────────────────────────────────────────

export interface ServerContext {
  DOWNLOAD_PATH: string;
  TRANSCODE_PATH: string;
  durationCache: Map<string, number>;
  seekIndexCache: Map<string, SeekEntry[]>;
  seekIndexPending: Set<string>;
  activeFiles: Map<string, Set<number>>;
  completedFiles: Map<string, CompletedFile>;
  streamTracker: Map<string, StreamEntry>;
  activeTranscodes: Map<string, ActiveTranscode>;
  availabilityCache: Map<string, AvailEntry>;
  AVAIL_TTL: number;
  introCache: Map<string, IntroEntry>;
  probeCache: Map<string, ProbeResult>;
  pcAuthToken: string;
  rcSessions: Map<string, RCSession>;
  watchHistory: WatchHistory;
  savedList: SavedList;
  log: LogFn;
}
