import { spawn } from "child_process";
import type { SeekEntry } from "../types.js";

// ── Seek Index ─────────────────────────────────────────────────────────
// Builds a keyframe index (time -> byte offset) from ffprobe output.

const BUFFER_SIZE = 10 * 1024 * 1024; // 10MB of data beyond seek point

/**
 * Build a keyframe index for a media file.
 * Returns [{ time: number, offset: number }, ...] sorted by time.
 */
export function buildSeekIndex(filePath: string, timeoutMs: number = 15000): Promise<SeekEntry[]> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffprobe", [
      "-v", "quiet",
      "-print_format", "json",
      "-select_streams", "v:0",
      "-show_entries", "packet=pos,pts_time,flags",
      "-skip_frame", "nokey",
      filePath,
    ], { stdio: ["ignore", "pipe", "pipe"] });

    let out = "";
    proc.stdout.on("data", (d: Buffer) => { out += d.toString(); });

    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("ffprobe timeout"));
    }, timeoutMs);

    proc.on("close", (code: number | null) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`ffprobe exited with code ${code}`));
      try {
        const data = JSON.parse(out);
        const packets: Array<{ pts_time: string; pos: string; flags: string }> = data.packets || [];
        const index: SeekEntry[] = [];
        for (const pkt of packets) {
          const time = parseFloat(pkt.pts_time);
          const offset = parseInt(pkt.pos, 10);
          if (isFinite(time) && time >= 0 && isFinite(offset) && offset >= 0) {
            index.push({ time, offset });
          }
        }
        index.sort((a, b) => a.time - b.time);
        resolve(index);
      } catch (e) {
        reject(new Error("Failed to parse ffprobe output: " + (e as Error).message));
      }
    });

    proc.on("error", (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Binary search the seek index for the keyframe at or before the target time.
 */
export function findSeekOffset(index: SeekEntry[], timeSeconds: number): SeekEntry | null {
  if (!index || index.length === 0) return null;

  let lo = 0, hi = index.length - 1, best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (index[mid].time <= timeSeconds) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return index[best];
}

/**
 * Calculate the byte range needed for a seek operation.
 */
export function getSeekByteRange(seekPoint: SeekEntry, fileLength: number): { byteStart: number; byteEnd: number } {
  const byteStart = seekPoint.offset;
  const byteEnd = Math.min(byteStart + BUFFER_SIZE, fileLength - 1);
  return { byteStart, byteEnd };
}
