import path from "path";
import { statSync } from "fs";
import type { Express, Request, Response, NextFunction } from "express";
import { getActiveDebridStreamByKey } from "../lib/torrent/debrid.js";
import {
  serveLiveTranscode as _serveLiveTranscode,
} from "../lib/media/transcode.js";
import type { ServerContext } from "../lib/types.js";

export default function streamRoutes(app: Express, ctx: ServerContext): void {
  const { log } = ctx;

  // ── Debrid stream proxy ──────────────────────────────────────────
  // Proxies an already-authorized debrid direct download URL with range request support.
  app.get("/api/debrid-stream", async (req: Request, res: Response) => {
    const streamKey = req.query.streamKey as string;
    if (!streamKey) return res.status(400).json({ error: "streamKey required" });

    const activeStream = getActiveDebridStreamByKey(streamKey);
    if (!activeStream) return res.status(404).json({ error: "stream not found" });

    const { url } = activeStream;

    const seekTo = parseFloat(req.query.t as string) || 0;
    const audioStreamIdx = req.query.audio ? parseInt(req.query.audio as string, 10) : null;

    // Determine file extension for content type
    let ext: string;
    try {
      ext = path.extname(new URL(url).pathname).toLowerCase() || ".mkv";
    } catch {
      return res.status(400).json({ error: "Invalid URL" });
    }

    if (seekTo > 0 || audioStreamIdx !== null) {
      // Transcode path — ffmpeg for seeking or audio demux
      log("info", "Debrid stream via transcode", { ext, seekTo });
      return _serveLiveTranscode({
        inputPath: url,
        useStdin: false,
        seekTo,
        audioStreamIdx,
        streamKey: null,
      }, req, res, ctx);
    }

    // Direct proxy with range support
    try {
      const headers: Record<string, string> = {};
      if (req.headers.range) headers["Range"] = req.headers.range;

      const upstream = await fetch(url, { headers });
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).json({ error: "debrid_stream_failed" });
      }

      res.status(upstream.status);

      // Forward relevant headers
      const fwd = ["content-type", "content-length", "content-range", "accept-ranges"];
      for (const h of fwd) {
        const v = upstream.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      if (!upstream.headers.get("content-type")) {
        res.setHeader("Content-Type", ext === ".webm" ? "video/webm" : "video/mp4");
      }

      // Pipe the body
      if (upstream.body) {
        const reader = upstream.body.getReader();
        const pump = async () => {
          while (true) {
            const { done, value } = await reader.read();
            if (done) { res.end(); return; }
            if (!res.write(value)) {
              await new Promise<void>((r) => res.once("drain", r));
            }
          }
        };
        res.on("close", () => reader.cancel());
        pump().catch(() => res.end());
      } else {
        res.end();
      }
    } catch (err) {
      log("err", "Debrid stream proxy failed", { error: (err as Error).message });
      if (!res.headersSent) res.status(502).json({ error: "debrid_proxy_failed" });
    }
  });
}
