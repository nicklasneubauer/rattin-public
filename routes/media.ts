import path from "path";
import fs from "fs";
import { createReadStream, statSync } from "fs";
import { spawn } from "child_process";
import type { Express, Request, Response } from "express";
import { jobKey } from "../lib/cache/torrent-caches.js";
import { VIDEO_EXTENSIONS, SUBTITLE_EXTENSIONS, srtToVtt } from "../lib/media/media-utils.js";
import { detectIntro, lookupExternal } from "../lib/media/intro-detect.js";
import type { ServerContext } from "../lib/types.js";
import { getActiveDebridUrl } from "../lib/torrent/debrid.js";

export default function mediaRoutes(app: Express, ctx: ServerContext): void {
  const {
    log, DOWNLOAD_PATH,
    durationCache, introCache,
  } = ctx;

  // Duration endpoint - ffprobe the video to get total duration
  app.get("/api/duration/:infoHash/:fileIndex", (req: Request, res: Response) => {
    const { infoHash, fileIndex } = req.params as Record<string, string>;
    const cacheKey = `${infoHash}:${fileIndex}`;
    if (durationCache.has(cacheKey)) {
      return res.json({ duration: durationCache.get(cacheKey) });
    }

    const debridUrl = getActiveDebridUrl(infoHash, parseInt(fileIndex, 10));
    if (!debridUrl) return res.status(404).json({ error: "Stream not found" });

    const probe = spawn("ffprobe", [
      "-v", "quiet", "-print_format", "json",
      "-show_format",
      debridUrl,
    ], { stdio: ["ignore", "pipe", "pipe"] });

    let out = "";
    probe.stdout!.on("data", (d: Buffer) => { out += d.toString(); });
    probe.on("close", (code: number | null) => {
      if (code !== 0) return res.json({ duration: null });
      try {
        const data = JSON.parse(out);
        const dur = parseFloat(data.format?.duration);
        if (dur && isFinite(dur)) {
          durationCache.set(cacheKey, dur);
          return res.json({ duration: dur });
        }
      } catch {}
      res.json({ duration: null });
    });
  });

  // Probe embedded subtitle streams in a video file
  app.get("/api/subtitles/:infoHash/:fileIndex", (req: Request, res: Response) => {
    res.removeHeader("ETag");
    res.setHeader("Cache-Control", "no-store");
    const { infoHash, fileIndex } = req.params as Record<string, string>;

    const debridUrl = getActiveDebridUrl(infoHash, parseInt(fileIndex, 10));
    if (!debridUrl) return res.status(404).json({ error: "Stream not found" });

    // Use ffprobe to list subtitle streams
    const probe = spawn("ffprobe", [
      "-v", "quiet", "-print_format", "json",
      "-show_streams", "-select_streams", "s",
      debridUrl,
    ], { stdio: ["ignore", "pipe", "pipe"] });

    let out = "";
    probe.stdout!.on("data", (d: Buffer) => { out += d.toString(); });
    probe.on("close", (code: number | null) => {
      if (code !== 0) return res.json({ tracks: [], complete: true });
      try {
        const data = JSON.parse(out);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tracks = (data.streams || []).map((s: any) => ({
          streamIndex: s.index,
          lang: s.tags?.language || null,
          title: s.tags?.title || null,
          codec: s.codec_name,
        }));
        log("info", "Subtitle probe", { path: debridUrl.slice(-60), tracks: tracks.length });
        res.json({ tracks, complete: true });
      } catch {
        res.json({ tracks: [], complete: true });
      }
    });
  });

  // List embedded audio streams
  app.get("/api/audio-tracks/:infoHash/:fileIndex", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const { infoHash, fileIndex } = req.params as Record<string, string>;

    const debridUrl = getActiveDebridUrl(infoHash, parseInt(fileIndex, 10));
    if (!debridUrl) return res.status(404).json({ error: "Stream not found" });

    const probe = spawn("ffprobe", [
      "-v", "quiet", "-print_format", "json",
      "-show_streams", "-select_streams", "a",
      debridUrl,
    ], { stdio: ["ignore", "pipe", "pipe"] });

    let out = "";
    probe.stdout!.on("data", (d: Buffer) => { out += d.toString(); });
    probe.on("close", (code: number | null) => {
      if (code !== 0) return res.json({ tracks: [], complete: true });
      try {
        const data = JSON.parse(out);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tracks = (data.streams || []).map((s: any) => ({
          streamIndex: s.index,
          lang: s.tags?.language || null,
          title: s.tags?.title || null,
          codec: s.codec_name,
          channels: s.channels || 0,
        }));
        log("info", "Audio track probe", { path: debridUrl.slice(-60), tracks: tracks.length });
        res.json({ tracks, complete: true });
      } catch {
        res.json({ tracks: [], complete: true });
      }
    });
  });

  // Intro detection — returns skip timestamps for TV episode intros
  app.get("/api/intro/:infoHash/:fileIndex", async (req: Request, res: Response) => {
    const { infoHash, fileIndex } = req.params as Record<string, string>;
    res.set("Cache-Control", "no-store");
    const tmdbId = req.query.tmdbId as string | undefined;
    const season = parseInt(req.query.season as string, 10);
    const episode = parseInt(req.query.episode as string, 10);
    const title = (req.query.title as string) || "";

    // Check cache first
    if (tmdbId && season) {
      const cacheKey = `${tmdbId}:${season}`;
      const cached = introCache.get(cacheKey);
      if (cached && cached.source === "fingerprint") {
        return res.json({ detected: true, ...cached });
      }
    }

    // Scan download directory for video files for fingerprinting
    const siblingPaths: string[] = [];
    try {
      for (const dir of fs.readdirSync(DOWNLOAD_PATH)) {
        const dirPath = path.join(DOWNLOAD_PATH, dir);
        try {
          if (!fs.statSync(dirPath).isDirectory()) continue;
          for (const fname of fs.readdirSync(dirPath)) {
            const ext = path.extname(fname).toLowerCase();
            if (!VIDEO_EXTENSIONS.includes(ext)) continue;
            const fp = path.join(dirPath, fname);
            try {
              if (statSync(fp).size > 50_000_000) siblingPaths.push(fp);
            } catch {}
          }
        } catch {}
      }
    } catch {}

    // Try fingerprint detection if we have 2+ files
    if (siblingPaths.length >= 2) {
      try {
        const result = await detectIntro(siblingPaths);
        if (result) {
          const entry = { intro_start: result.intro_start, intro_end: result.intro_end, source: "fingerprint" as const };
          if (tmdbId && season) introCache.set(`${tmdbId}:${season}`, entry);
          return res.json({ detected: true, ...entry });
        }
      } catch (err) {
        log("warn", "Intro fingerprint detection failed", { error: (err as Error).message });
      }
    }

    // Fallback: AniSkip external lookup
    if (title && episode) {
      const dur = durationCache.get(`${infoHash}:${fileIndex}`) || 0;
      try {
        const result = await lookupExternal(title, season || 1, episode, dur);
        if (result) {
          const entry = { intro_start: result.intro_start, intro_end: result.intro_end, source: "external" as const };
          if (tmdbId && season) introCache.set(`${tmdbId}:${season}`, entry);
          return res.json({ detected: true, ...entry });
        }
      } catch (err) {
        log("warn", "AniSkip lookup failed", { error: (err as Error).message });
      }
    }

    res.json({ detected: false });
  });

  // Extract an embedded subtitle stream as WebVTT
  app.get("/api/subtitle-extract/:infoHash/:fileIndex/:streamIndex", (req: Request, res: Response) => {
    const params = req.params as Record<string, string>;

    const debridUrl = getActiveDebridUrl(params.infoHash, parseInt(params.fileIndex, 10));
    if (!debridUrl) return res.status(404).json({ error: "Stream not found" });

    const streamIdx = parseInt(params.streamIndex, 10);
    if (isNaN(streamIdx) || streamIdx < 0 || streamIdx > 100) {
      return res.status(400).json({ error: "Invalid stream index" });
    }

    const offset = parseFloat(req.query.offset as string) || 0;
    log("info", "Extracting embedded subtitle", { path: debridUrl.slice(-60), stream: streamIdx, offset });

    const args = [
      ...(offset > 0 ? ["-ss", String(offset)] : []),
      "-i", debridUrl,
      "-map", `0:${streamIdx}`,
      "-f", "webvtt",
      "-v", "warning",
      "pipe:1",
    ];
    const ffmpeg = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });

    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    ffmpeg.stdout!.pipe(res);
    ffmpeg.stderr!.on("data", (d: Buffer) => log("warn", "Sub extract: " + d.toString().trim()));
    ffmpeg.on("close", (code: number | null) => {
      if (code !== 0) log("err", "Sub extract failed", { stream: streamIdx, code });
    });
    res.on("close", () => ffmpeg.kill());
  });

}
