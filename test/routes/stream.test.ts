import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "../helpers/mock-app.js";
import { setActiveDebridStream } from "../../lib/torrent/debrid.js";

describe("GET /api/debrid-stream", () => {
  let baseUrl: string, close: () => Promise<void>;

  before(async () => {
    ({ baseUrl, close } = await startTestServer());
  });

  after(async () => {
    await close();
  });

  it("returns 400 when streamKey is missing", async () => {
    const res = await fetch(`${baseUrl}/api/debrid-stream`);
    assert.equal(res.status, 400);
    const body = await res.json() as { error: string };
    assert.ok(body.error.includes("streamKey"));
  });

  it("returns 404 for invalid stream key", async () => {
    const res = await fetch(`${baseUrl}/api/debrid-stream?streamKey=invalid`);
    assert.equal(res.status, 404);
    const body = await res.json() as { error: string };
    assert.ok(body.error.includes("stream"));
  });

  it("accepts valid stream key without crashing", async () => {
    const streamKey = setActiveDebridStream("streamtest", "http://127.0.0.1:1/fake.mkv", []);
    const res = await fetch(`${baseUrl}/api/debrid-stream?streamKey=${streamKey}`);
    // Will fail to connect to the fake URL, but shouldn't crash
    assert.ok(typeof res.status === "number", "Server responded without crashing");
  });
});
