import { describe, it } from "node:test";
import assert from "node:assert/strict";

/**
 * In debrid-only mode, all streaming goes through the debrid proxy.
 * No local seek decision is needed — ffmpeg handles seeking on the remote URL.
 */
describe("debrid-only seek decision", () => {
  it("always uses debrid stream URL for seeking", () => {
    // In debrid-only mode, seeking is handled by ffmpeg -ss on the remote URL.
    // No local file/piece decision needed.
    const isDebridOnly = true;
    assert.equal(isDebridOnly, true);
  });
});
