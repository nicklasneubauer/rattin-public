import path from "path";
import type { Express, Request, Response } from "express";
import { jobKey } from "../lib/cache/torrent-caches.js";
import {
  VIDEO_EXTENSIONS, AUDIO_EXTENSIONS, SUBTITLE_EXTENSIONS,
  isAllowedFile,
} from "../lib/media/media-utils.js";
import type { ServerContext } from "../lib/types.js";
import { getActiveDebridFiles } from "../lib/torrent/debrid.js";

export default function statusRoutes(app: Express, ctx: ServerContext): void {
  const {
    log,
    durationCache, completedFiles,
  } = ctx;

  app.get("/api/status/:infoHash", (req: Request, res: Response) => {
    const { infoHash } = req.params as Record<string, string>;

    // Check for cached files on disk
    const diskFiles: Array<Record<string, unknown>> = [];
    for (const [key, info] of completedFiles) {
      if (key.startsWith(infoHash + ":")) {
        const idx = parseInt(key.split(":")[1], 10);
        const ext = path.extname(info.name).toLowerCase();
        diskFiles.push({
          index: idx, name: info.name, length: info.size,
          downloaded: info.size, progress: 1,
          isVideo: VIDEO_EXTENSIONS.includes(ext),
          isAudio: AUDIO_EXTENSIONS.includes(ext),
          isSubtitle: SUBTITLE_EXTENSIONS.includes(ext),
          isAllowed: isAllowedFile(info.name),
          duration: durationCache.get(key) || null,
        });
      }
    }
    if (diskFiles.length > 0) {
      return res.json({
        infoHash, name: "(cached on disk)",
        downloadSpeed: 0, uploadSpeed: 0, progress: 1,
        downloaded: 0, totalSize: 0, numPeers: 0, timeRemaining: 0,
        files: diskFiles,
      });
    }

    // Debrid: return file list from debrid torrent info
    const debridFiles = getActiveDebridFiles(infoHash);
    if (debridFiles.length > 0) {
      const files = debridFiles.map((f, i) => {
        const ext = path.extname(f.path).toLowerCase();
        return {
          index: f.id - 1,
          name: f.path.replace(/^\//, ""),
          path: f.path.replace(/^\//, ""),
          length: f.bytes,
          downloaded: f.bytes,
          progress: 1,
          isVideo: VIDEO_EXTENSIONS.includes(ext),
          isAudio: AUDIO_EXTENSIONS.includes(ext),
          isSubtitle: SUBTITLE_EXTENSIONS.includes(ext),
          isAllowed: isAllowedFile(f.path),
          duration: null,
        };
      });
      return res.json({
        infoHash, name: "(debrid)",
        downloadSpeed: 0, uploadSpeed: 0, progress: 1,
        downloaded: 0, totalSize: 0, numPeers: 0, timeRemaining: 0,
        files,
      });
    }

    return res.status(404).json({ error: "Torrent not found" });
  });

  // Lightweight heartbeat — keeps idle tracker alive (middleware calls touch())
  app.get("/api/heartbeat", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });
}
