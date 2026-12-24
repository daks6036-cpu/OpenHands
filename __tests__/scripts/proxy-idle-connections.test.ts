// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { server as mswServer } from "#/mocks/node";
import { createProxyHandlers } from "../../scripts/proxy-utils.mjs";

/**
 * Uvicorn closes a connection that was idle for 5 seconds. A proxied request
 * sent on it at that moment used to answer "Bad Gateway".
 */

let connections = 0;
let backend: Server;
let front: Server;
let base = "";

const listen = (server: Server) =>
  new Promise<string>((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    );
  });
const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

beforeAll(async () => {
  mswServer.close();
  backend = createServer(async (req, res) => {
    if (req.url === "/slow") await wait(4000);
    res.end(req.url);
  });
  backend.keepAliveTimeout = 60_000;
  backend.on("connection", () => {
    connections += 1;
  });
  const target = await listen(backend);
  const { proxyHttp } = createProxyHandlers();
  front = createServer((req, res) => proxyHttp(req, res, target));
  base = await listen(front);
});

afterAll(() => {
  backend.close();
  front.close();
  mswServer.listen({ onUnhandledFrame: "bypass" });
});

const get = async (path: string) => (await fetch(base + path)).text();

it("reuses a busy connection, and gives an idle one up before the server does", async () => {
  await get("/first");
  await get("/second");
  expect(connections).toBe(1);

  await wait(3500);
  await get("/third");
  expect(connections).toBe(2);
}, 10_000);

it("waits for an answer that takes longer than the idle time", async () => {
  expect(await get("/slow")).toBe("/slow");
}, 10_000);
