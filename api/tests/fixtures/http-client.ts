import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { TestContext } from "node:test";
import request from "supertest";

export async function createHttpClient(t: TestContext, app: RequestListener) {
  // Supertest sends requests to IPv4 loopback. Reserve the port on that address.
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));

  return request(server);
}

export type HttpTestClient = Awaited<ReturnType<typeof createHttpClient>>;
