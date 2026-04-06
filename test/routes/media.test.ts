import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, type TestServerResult } from "../helpers/mock-app.js";

describe("Media routes (debrid-only)", () => {
  let baseUrl: string, close: () => Promise<void>;

  before(async () => {
    ({ baseUrl, close } = await startTestServer() as TestServerResult);
  });

  after(async () => {
    await close();
  });

  // ── GET /api/duration ─────────────────────────────────────────────────

  describe("GET /api/duration/:hash/:fileIndex", () => {
    it("returns 404 when no debrid stream found", async () => {
      const res = await fetch(`${baseUrl}/api/duration/nonexistent/0`);
      assert.equal(res.status, 404);
      const body = await res.json() as { error: string };
      assert.equal(body.error, "Stream not found");
    });
  });

  // ── GET /api/subtitles ────────────────────────────────────────────────

  describe("GET /api/subtitles/:hash/:fileIndex", () => {
    it("returns 404 when no debrid stream found", async () => {
      const res = await fetch(`${baseUrl}/api/subtitles/nonexistent/0`);
      assert.equal(res.status, 404);
      const body = await res.json() as { error: string };
      assert.equal(body.error, "Stream not found");
    });
  });

  // ── GET /api/audio-tracks ─────────────────────────────────────────────

  describe("GET /api/audio-tracks/:hash/:fileIndex", () => {
    it("returns 404 when no debrid stream found", async () => {
      const res = await fetch(`${baseUrl}/api/audio-tracks/nonexistent/0`);
      assert.equal(res.status, 404);
      const body = await res.json() as { error: string };
      assert.equal(body.error, "Stream not found");
    });
  });

  // ── GET /api/intro ────────────────────────────────────────────────────

  describe("GET /api/intro/:hash/:fileIndex", () => {
    it("returns { detected: false } when no matching content", async () => {
      const res = await fetch(`${baseUrl}/api/intro/nonexistent/0`);
      assert.equal(res.status, 200);
      const body = await res.json() as { detected: boolean };
      assert.equal(body.detected, false);
    });
  });
});
