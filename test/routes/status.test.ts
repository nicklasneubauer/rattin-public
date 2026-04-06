import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "../helpers/mock-app.js";
import type { TestServerResult } from "../helpers/mock-app.js";

describe("Status routes (debrid-only)", () => {
  let baseUrl: string, close: () => Promise<void>;

  before(async () => {
    ({ baseUrl, close } = await startTestServer() as TestServerResult);
  });

  after(async () => {
    await close();
  });

  // ── GET /api/status/:infoHash ─────────────────────────────────────────

  describe("GET /api/status/:infoHash", () => {
    it("returns 404 for unknown hash", async () => {
      const res = await fetch(`${baseUrl}/api/status/unknownhash`);
      assert.equal(res.status, 404);
      const body = await res.json() as { error: string };
      assert.equal(body.error, "Torrent not found");
    });
  });

  // ── GET /api/heartbeat ───────────────────────────────────────────────

  describe("GET /api/heartbeat", () => {
    it("returns 200 with { ok: true }", async () => {
      const res = await fetch(`${baseUrl}/api/heartbeat`);
      assert.equal(res.status, 200);
      const body = await res.json() as { ok: boolean };
      assert.equal(body.ok, true);
    });
  });
});
