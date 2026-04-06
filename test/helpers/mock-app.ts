import type { AddressInfo } from "node:net";
import { createApp } from "../../server.js";

type AppResult = ReturnType<typeof createApp>;

export interface TestServerResult extends AppResult {
  baseUrl: string;
  server: import("http").Server;
  close: () => Promise<void>;
}

/**
 * Create an Express app for testing (debrid-only, no WebTorrent client).
 */
export function createTestApp(overrides: Record<string, unknown> = {}): AppResult {
  return createApp(overrides);
}

/**
 * Start the Express app on a random port.
 * Returns { baseUrl, server, close, ...appResult }.
 */
export function startTestServer(overrides: Record<string, unknown> = {}): Promise<TestServerResult> {
  return new Promise((resolve, reject) => {
    const appResult = createTestApp(overrides);
    const server = appResult.app.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;
      resolve({
        baseUrl,
        server,
        close: () => {
          // Stop the idle tracker to prevent process from hanging
          if (appResult.idleTracker) appResult.idleTracker.stop();
          return new Promise<void>((res) => {
            // Stop accepting new connections
            server.close(() => res());
            // Force-close existing keep-alive/SSE connections
            if (server.closeAllConnections) server.closeAllConnections();
          });
        },
        ...appResult,
      } as TestServerResult);
    });
    server.on("error", reject);
  });
}
