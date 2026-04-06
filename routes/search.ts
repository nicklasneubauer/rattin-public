import type { Express, Request, Response } from "express";
import { scoreTorrent, parseTags, hasWrongEpisode, coversTargetSeason } from "../lib/torrent/torrent-scoring.js";
import { searchTorrentio } from "../lib/torrent/torrentio.js";
import { getDebridProvider, setActiveDebridStream } from "../lib/torrent/debrid.js";
import type { ServerContext } from "../lib/types.js";

interface SearchResult {
  name: string;
  infoHash: string;
  size: number;
  seeders: number;
  leechers: number;
  source: string;
  seasonPack?: boolean;
  fileIdx?: number;
  languages?: string[];
  hasSubs?: boolean;
  subLanguages?: string[];
  multiAudio?: boolean;
  foreignOnly?: boolean;
}

export default function searchRoutes(app: Express, ctx: ServerContext): void {
  const { log, availabilityCache, AVAIL_TTL } = ctx;

const TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.bittor.pw:1337/announce",
  "udp://public.popcorn-tracker.org:6969/announce",
  "udp://tracker.dler.org:6969/announce",
  "udp://exodus.desync.com:6969",
  "udp://open.demonii.com:1337/announce",
];

async function searchTPB(query: string): Promise<SearchResult[]> {
  const url = `https://apibay.org/q.php?q=${encodeURIComponent(query)}`;
  const resp = await fetch(url, {
    headers: { "User-Agent": "Rattin/2.0" },
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data: any = await resp.json();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (Array.isArray(data) ? data : [])
    .filter((r: any) => r.id !== "0" && r.name !== "No results returned")
    .map((r: any) => ({
      name: r.name,
      infoHash: (r.info_hash || "").toLowerCase(),
      size: parseInt(r.size, 10) || 0,
      seeders: parseInt(r.seeders, 10) || 0,
      leechers: parseInt(r.leechers, 10) || 0,
      source: "tpb",
    }));
}

async function searchEZTV(query: string, imdbId: string | undefined): Promise<SearchResult[]> {
  if (!imdbId) return [];
  const numericId = imdbId.replace(/\D/g, "");
  if (!numericId) return [];
  try {
    const results: SearchResult[] = [];
    for (let page = 1; page <= 3; page++) {
      const url = `https://eztvx.to/api/get-torrents?imdb_id=${numericId}&limit=100&page=${page}`;
      const resp = await fetch(url, {
        headers: { "User-Agent": "Rattin/2.0" },
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) break;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await resp.json();
      if (!data.torrents || data.torrents.length === 0) break;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const t of data.torrents as any[]) {
        results.push({
          name: t.title || t.filename,
          infoHash: (t.hash || "").toLowerCase(),
          size: parseInt(t.size_bytes, 10) || 0,
          seeders: parseInt(t.seeds, 10) || 0,
          leechers: parseInt(t.peers, 10) || 0,
          source: "eztv",
        });
      }
      if (data.torrents.length < 100) break;
    }
    const terms = query.toLowerCase().split(/\s+/);
    return results.filter((r) => {
      const name = r.name.toLowerCase();
      return terms.every((term) => name.includes(term));
    });
  } catch {
    return [];
  }
}

async function searchYTS(query: string): Promise<SearchResult[]> {
  try {
    const url = `https://yts.mx/api/v2/list_movies.json?query_term=${encodeURIComponent(query)}&limit=20&sort_by=seeds`;
    const resp = await fetch(url, {
      headers: { "User-Agent": "Rattin/2.0" },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data: any = await resp.json();
    if (!data.data?.movies) return [];
    const results: SearchResult[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const movie of data.data.movies as any[]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const torrent of (movie.torrents || []) as any[]) {
        results.push({
          name: `${movie.title_long} ${torrent.quality} ${torrent.type}`.trim(),
          infoHash: (torrent.hash || "").toLowerCase(),
          size: parseInt(torrent.size_bytes, 10) || 0,
          seeders: parseInt(torrent.seeds, 10) || 0,
          leechers: parseInt(torrent.peers, 10) || 0,
          source: "yts",
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function searchTorrents(query: string, imdbId?: string): Promise<SearchResult[]> {
  const [tpb, eztv, yts] = await Promise.allSettled([
    searchTPB(query),
    searchEZTV(query, imdbId),
    searchYTS(query),
  ]);

  const all: SearchResult[] = [
    ...(tpb.status === "fulfilled" ? tpb.value : []),
    ...(eztv.status === "fulfilled" ? eztv.value : []),
    ...(yts.status === "fulfilled" ? yts.value : []),
  ];

  // Dedupe by infoHash, keep the one with more seeders
  const seen = new Map<string, SearchResult>();
  for (const r of all) {
    if (!r.infoHash) continue;
    const existing = seen.get(r.infoHash);
    if (!existing || r.seeders > existing.seeders) {
      seen.set(r.infoHash, r);
    }
  }

  const merged = [...seen.values()];
  log("info", "Multi-provider search", {
    query,
    tpb: tpb.status === "fulfilled" ? tpb.value.length : 0,
    eztv: eztv.status === "fulfilled" ? eztv.value.length : 0,
    yts: yts.status === "fulfilled" ? yts.value.length : 0,
    merged: merged.length,
  });

  return merged;
}


// ---- Availability Check ----

async function checkOneAvailability(title: string, year: string | number | undefined, type: string): Promise<boolean> {
  const cacheKey = `${title.toLowerCase()}:${year || ""}`;
  const cached = availabilityCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < AVAIL_TTL) return cached.available;

  const query = year ? `${title} ${year}` : title;
  try {
    const results = await searchTorrents(query);
    const hasMatch = results.some((r) => scoreTorrent(r, title, year as number | undefined, type) > 0);
    availabilityCache.set(cacheKey, { available: hasMatch, ts: Date.now() });
    return hasMatch;
  } catch {
    return false;
  }
}

async function runPool<T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<T[]> {
  const results: T[] = [];
  let i = 0;
  async function worker() {
    while (i < tasks.length) {
      const idx = i++;
      results[idx] = await tasks[idx]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  return results;
}

app.post("/api/check-availability", async (req: Request, res: Response) => {
  const { items } = req.body as { items?: Array<{ id: number; title: string; year?: string; type?: string }> };
  if (!Array.isArray(items) || items.length === 0) return res.json({ available: [] });

  const capped = items.slice(0, 40);
  const tasks = capped.map((item) => () =>
    checkOneAvailability(item.title, item.year, item.type || "movie").then((ok) => ok ? item.id : null)
  );

  try {
    const results = await runPool(tasks, 6);
    const available = results.filter(Boolean);
    log("info", "Availability check", { requested: capped.length, available: available.length });
    res.json({ available });
  } catch (err) {
    log("err", "Availability check failed", { error: (err as Error).message });
    res.json({ available: capped.map((i) => i.id) }); // fail open — show everything
  }
});


async function searchTV(title: string, season: number, episode: number, imdbId?: string): Promise<SearchResult[]> {
  // Primary: try Torrentio (requires IMDB ID)
  if (imdbId) {
    try {
      const torrentioResults = await searchTorrentio(imdbId, "tv", season, episode);
      if (torrentioResults.length > 0) {
        log("info", "Torrentio search succeeded", { title, season, episode, results: torrentioResults.length });
        return torrentioResults;
      }
    } catch (err) {
      log("warn", "Torrentio search failed, falling back", { error: (err as Error).message });
    }
  }

  // Fallback: existing multi-provider search
  log("info", "Using fallback search", { title, season, episode });
  const s = String(season).padStart(2, "0");
  const e = String(episode).padStart(2, "0");
  const episodeQuery = `${title} S${s}E${e}`;
  const seasonQuery = `${title} S${s}`;
  const titleQuery = title;

  const [episodeResults, seasonResults, titleResults] = await Promise.all([
    searchTorrents(episodeQuery, imdbId),
    searchTorrents(seasonQuery, imdbId),
    searchTorrents(titleQuery, imdbId),
  ]);

  const filteredTitleResults = titleResults.filter((r) => coversTargetSeason(r.name, season));

  const seen = new Map<string, SearchResult>();
  for (const r of [...episodeResults, ...seasonResults, ...filteredTitleResults]) {
    if (!r.infoHash) continue;
    if (hasWrongEpisode(r.name, season, episode)) continue;

    const existing = seen.get(r.infoHash);
    if (!existing || r.seeders > existing.seeders) {
      const sPad = String(Math.abs(season)).padStart(2, "0");
      const ePad = String(Math.abs(episode)).padStart(2, "0");
      const hasEp = new RegExp(`S${sPad}E${ePad}(?!\\d)`, "i").test(r.name)
        || new RegExp(`S${Math.abs(season)}E${Math.abs(episode)}(?!\\d)`, "i").test(r.name);
      const hasSsn = new RegExp(`S${s}(?!\\d)`, "i").test(r.name)
        || /complete|full.season|season.\d|all.seasons/i.test(r.name)
        || coversTargetSeason(r.name, season);
      const isSeasonPack = !hasEp && hasSsn;
      seen.set(r.infoHash, { ...r, seasonPack: isSeasonPack });
    }
  }
  return [...seen.values()];
}

// Return scored torrent options for user selection
app.post("/api/search-streams", async (req: Request, res: Response) => {
  const { title, year, type, season, episode, imdbId } = req.body as {
    title: string; year?: number; type?: string; season?: number; episode?: number; imdbId?: string;
  };
  if (!title) return res.status(400).json({ error: "Title is required" });

  let results: SearchResult[];
  if (type === "tv" && season && episode) {
    results = await searchTV(title, season, episode, imdbId);
  } else {
    // Primary: try Torrentio for movies
    if (imdbId) {
      try {
        const torrentioResults = await searchTorrentio(imdbId, "movie");
        if (torrentioResults.length > 0) {
          log("info", "Torrentio movie search succeeded", { title, results: torrentioResults.length });
          results = torrentioResults;
        } else {
          const query = year ? `${title} ${year}` : title;
          results = await searchTorrents(query, imdbId);
        }
      } catch {
        const query = year ? `${title} ${year}` : title;
        results = await searchTorrents(query, imdbId);
      }
    } else {
      const query = year ? `${title} ${year}` : title;
      results = await searchTorrents(query, imdbId);
    }
  }

  try {
    // Deduplicate by infoHash (keep the one with more seeders)
    const deduped = new Map<string, SearchResult>();
    for (const r of results) {
      const key = r.infoHash;
      const existing = deduped.get(key);
      if (!existing || r.seeders > existing.seeders) {
        deduped.set(key, r);
      }
    }

    const scored = [...deduped.values()]
      .map((r) => {
        const tags = parseTags(r.name);
        return {
          name: r.name,
          infoHash: r.infoHash,
          seeders: r.seeders,
          leechers: r.leechers,
          size: r.size,
          source: r.source,
          score: scoreTorrent(r, title, year, type || "movie"),
          tags,
          seasonPack: r.seasonPack || false,
          fileIdx: r.fileIdx,
          languages: r.languages || [],
          hasSubs: r.hasSubs || false,
          subLanguages: r.subLanguages || [],
          multiAudio: r.multiAudio || false,
          foreignOnly: r.foreignOnly || false,
        };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || b.seeders - a.seeders)
      .slice(0, 50);

    // Check debrid cache availability if configured
    const debrid = getDebridProvider();
    if (debrid && scored.length > 0) {
      try {
        const hashes = scored.map((r) => r.infoHash);
        const cached = await debrid.checkCached(hashes);
        for (const r of scored) {
          if (cached.get(r.infoHash.toLowerCase())) {
            (r as typeof r & { cached?: boolean }).cached = true;
          }
        }
      } catch (err) {
        log("warn", "Debrid cache check failed", { error: (err as Error).message });
      }
    }

    res.json({ results: scored });
  } catch (err) {
    log("err", "Search streams failed", { error: (err as Error).message });
    res.json({ results: [] });
  }
});

interface TorrentPlayResult {
  infoHash: string;
  fileIndex: number;
  fileName: string;
  torrentName: string;
  totalSize: number;
  tags: string[];
  debridStreamKey: string;
}

app.post("/api/auto-play", async (req: Request, res: Response) => {
  const { title, year, type, season, episode, imdbId } = req.body as {
    title: string; year?: number; type?: string; season?: number; episode?: number; imdbId?: string;
  };
  if (!title) return res.status(400).json({ error: "Title is required" });

  const debrid = getDebridProvider();
  if (!debrid) {
    return res.status(400).json({ error: "debrid_not_configured" });
  }

  let results: SearchResult[];
  if (type === "tv" && season && episode) {
    log("info", "Auto-play search (TV)", { title, season, episode });
    results = await searchTV(title, season, episode, imdbId);
  } else {
    if (imdbId) {
      try {
        const torrentioResults = await searchTorrentio(imdbId, "movie");
        if (torrentioResults.length > 0) {
          log("info", "Auto-play Torrentio succeeded", { title, results: torrentioResults.length });
          results = torrentioResults;
        } else {
          const query = year ? `${title} ${year}` : title;
          log("info", "Auto-play search", { query });
          results = await searchTorrents(query, imdbId);
        }
      } catch {
        const query = year ? `${title} ${year}` : title;
        log("info", "Auto-play fallback search", { query });
        results = await searchTorrents(query, imdbId);
      }
    } else {
      const query = year ? `${title} ${year}` : title;
      log("info", "Auto-play search", { query });
      results = await searchTorrents(query, imdbId);
    }
  }

  try {
    if (results.length === 0) {
      log("info", "Auto-play: no results");
      return res.status(404).json({ error: "not_found" });
    }

    const scored = results
      .map((r) => ({ ...r, score: scoreTorrent(r, title, year, type || "movie") }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || b.seeders - a.seeders);

    if (scored.length === 0) {
      log("info", "Auto-play: no quality matches", { total: results.length });
      return res.status(404).json({ error: "not_found" });
    }

    // Prefer best 1080p torrent for auto-play
    const best1080 = scored.find((r) => /1080p/i.test(r.name));
    if (best1080) {
      const topIdx = scored.indexOf(best1080);
      if (topIdx > 0) {
        scored.splice(topIdx, 1);
        scored.unshift(best1080);
        log("info", "Auto-play: promoted 1080p candidate", { name: best1080.name, score: best1080.score });
      }
    }

    // Try debrid — loop through top candidates until one works
    const candidates = scored.slice(0, 5);
    for (const candidate of candidates) {
      const tags = parseTags(candidate.name);
      const trackerParams = TRACKERS.map((t) => `&tr=${encodeURIComponent(t)}`).join("");
      const magnet = `magnet:?xt=urn:btih:${candidate.infoHash}&dn=${encodeURIComponent(candidate.name)}${trackerParams}`;
      try {
        log("info", "Auto-play selected", { name: candidate.name, score: candidate.score, seeders: candidate.seeders });
        const stream = await debrid.unrestrict(magnet, candidate.fileIdx);
        log("info", "Auto-play via debrid", { name: candidate.name, filename: stream.filename });
        const debridStreamKey = setActiveDebridStream(candidate.infoHash, stream.url, stream.files);
        return res.json({
          infoHash: candidate.infoHash, fileIndex: stream.fileIndex, fileName: stream.filename,
          torrentName: candidate.name, totalSize: stream.filesize, tags, debridStreamKey,
        } satisfies TorrentPlayResult);
      } catch (err) {
        log("warn", "Debrid failed for candidate, trying next", { name: candidate.name, error: (err as Error).message });
      }
    }
    log("err", "Debrid failed for all candidates", {});
    return res.status(502).json({ error: "debrid_failed" });
  } catch (err) {
    log("err", "Auto-play failed", { error: (err as Error).message });
    if (!res.headersSent) res.status(500).json({ error: "stream_failed" });
  }
});

// Play a specific torrent by infoHash (user-selected from search-streams)
app.post("/api/play-torrent", async (req: Request, res: Response) => {
  const { infoHash, name, season, episode, fileIdx } = req.body as {
    infoHash: string; name?: string; season?: number; episode?: number; fileIdx?: number;
  };
  if (!infoHash) return res.status(400).json({ error: "infoHash is required" });

  const debrid = getDebridProvider();
  if (!debrid) {
    return res.status(400).json({ error: "debrid_not_configured" });
  }

  const tags = parseTags(name || "");
  const trackerParams = TRACKERS.map((t) => `&tr=${encodeURIComponent(t)}`).join("");
  const magnet = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(name || "")}${trackerParams}`;

  try {
    const stream = await debrid.unrestrict(magnet, fileIdx);
    log("info", "Play-torrent via debrid", { infoHash, filename: stream.filename });
    const debridStreamKey = setActiveDebridStream(infoHash, stream.url, stream.files);
    return res.json({
      infoHash,
      fileIndex: stream.fileIndex,
      fileName: stream.filename,
      torrentName: name || stream.filename,
      totalSize: stream.filesize,
      tags,
      debridStreamKey,
    } satisfies TorrentPlayResult);
  } catch (err) {
    log("err", "Debrid failed", { infoHash, error: (err as Error).message });
    return res.status(502).json({ error: "debrid_failed" });
  }
});

}
