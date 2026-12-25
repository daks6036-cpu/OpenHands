// @vitest-environment node
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { server as mswServer } from "#/mocks/node";
import {
  createLocalModel,
  readLocalModelLaunch,
} from "../../scripts/evercode-local-model.mjs";

/**
 * The install of the free model with real downloads over HTTP, a real archive
 * and a real process. Only the files are small stand-ins.
 */

const GB = 1e9;
const root = mkdtempSync(join(tmpdir(), "evercode-local-model-"));
const digest = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");

const weights = Buffer.alloc(300_000, "weights");
let archive: Buffer;
let files: Server;
let filesUrl = "";
let port = 0;
let dir = "";
let ranges: (string | undefined)[] = [];
let cutAt = 0;
const children: ChildProcess[] = [];

const listen = (server: Server) =>
  new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port),
    );
  });

/** A `llama-server` that only answers whether it is up. */
const FAKE_SERVER = `#!${process.execPath}
const port = process.argv[process.argv.indexOf("--port") + 1];
require("node:http").createServer((req, res) => res.end("ok")).listen(port, "127.0.0.1");
`;

function buildArchive() {
  const home = join(root, "pack", "llama-test");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "llama-server"), FAKE_SERVER);
  chmodSync(join(home, "llama-server"), 0o755);
  const file = join(root, "runtime.tar.gz");
  execFileSync("tar", ["-czf", file, "-C", join(root, "pack"), "llama-test"]);
  return readFileSync(file);
}

function create(overrides: Record<string, unknown> = {}) {
  return createLocalModel({
    dir,
    supervised: true,
    env: { EVERCODE_LOCAL_MODEL_PORT: String(port) },
    platform: "test-os",
    memory: 16 * GB,
    startTimeoutMs: 8000,
    weights: [
      {
        minMemory: 6 * GB,
        contextSize: 32768,
        file: "model.gguf",
        url: `${filesUrl}/model.gguf`,
        bytes: weights.length,
        sha256: digest(weights),
      },
    ],
    runtimes: {
      "test-os": {
        file: "runtime.tar.gz",
        url: `${filesUrl}/runtime.tar.gz`,
        bytes: archive.length,
        sha256: digest(archive),
      },
    },
    ...overrides,
  });
}

/** What scripts/serve-preview-stack.mjs does once the launch file is there. */
async function startWhenInstalled() {
  const launch = await vi.waitFor(
    () => {
      const found = readLocalModelLaunch(dir);
      if (!found) throw new Error("not installed yet");
      return found;
    },
    { timeout: 5000 },
  );
  children.push(
    spawn(launch.command, launch.args, {
      env: { ...process.env, ...launch.env },
    }),
  );
  return launch;
}

describe("free model on this server", () => {
  beforeAll(async () => {
    mswServer.close();
    archive = buildArchive();
    files = createServer((req, res) => {
      const body = req.url === "/model.gguf" ? weights : archive;
      ranges.push(req.headers.range);
      const start = Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1]);
      const rest = body.subarray(start || 0);
      res.writeHead(start ? 206 : 200, { "content-length": rest.length });
      if (cutAt && req.url === "/model.gguf") {
        const part = rest.subarray(0, cutAt);
        cutAt = 0;
        res.write(part, () => setTimeout(() => res.destroy(), 50));
        return;
      }
      res.end(rest);
    });
    filesUrl = `http://127.0.0.1:${await listen(files)}`;
  });

  beforeEach(async () => {
    dir = mkdtempSync(join(root, "state-"));
    ranges = [];
    cutAt = 0;
    const probe = createServer();
    port = await listen(probe);
    await new Promise((resolve) => {
      probe.close(resolve);
    });
  });

  afterEach(() => {
    for (const child of children.splice(0)) child.kill("SIGKILL");
  });

  afterAll(() => {
    files.close();
    mswServer.listen({ onUnhandledFrame: "bypass" });
    rmSync(root, { recursive: true, force: true });
  });

  it("downloads the server and the model, and is ready once it answers", async () => {
    const model = create();
    expect(model.status()).toMatchObject({
      available: true,
      state: "off",
      totalBytes: weights.length + archive.length,
    });

    const ready = vi.fn(async () => {
      expect(model.status().state).toBe("starting");
    });
    model.install(ready);
    // A second click does not start a second download.
    model.install(ready);
    const launch = await startWhenInstalled();
    await vi.waitFor(() => expect(model.status().state).toBe("ready"), {
      timeout: 5000,
    });

    expect(ready).toHaveBeenCalledTimes(1);
    expect(ranges).toHaveLength(2);
    expect(readFileSync(join(dir, "model.gguf")).equals(weights)).toBe(true);
    // Only this user may read the key, and only with it does the server answer.
    expect(statSync(join(dir, "launch.json")).mode & 0o777).toBe(0o600);
    expect(launch.env.LLAMA_API_KEY).toMatch(/^[0-9a-f]{48}$/);
    expect(launch.args.join(" ")).not.toContain(launch.env.LLAMA_API_KEY);
    expect(launch.args.join(" ")).toContain("--host 127.0.0.1");
    expect(launch.args.join(" ")).toContain("--cors-origins localhost");
    // The sampling its makers advise for code. The defaults of the server make
    // it repeat one line until the answer is cut off.
    expect(launch.args.join(" ")).toContain("--temp 0.6 --top-p 0.95");
    expect(ready).toHaveBeenCalledWith({
      apiKey: launch.env.LLAMA_API_KEY,
      contextSize: 32768,
    });

    // After a restart it is still installed, and another account gets the same
    // key: a new one would lock out the first account.
    const restarted = create();
    expect(restarted.status().state).toBe("ready");
    const again = vi.fn(async () => {});
    restarted.install(again);
    await vi.waitFor(() => expect(restarted.status().state).toBe("ready"));
    expect(again).toHaveBeenCalledWith({
      apiKey: launch.env.LLAMA_API_KEY,
      contextSize: 32768,
    });
    expect(ranges).toHaveLength(2);
  });

  it("goes on where an interrupted download stopped", async () => {
    cutAt = 100_000;
    const model = create();
    model.install(async () => {});
    await startWhenInstalled();
    const resumed = ranges.find(Boolean);
    expect(resumed).toMatch(/^bytes=[1-9]\d*-$/);
    expect(readFileSync(join(dir, "model.gguf")).equals(weights)).toBe(true);
  });

  it("refuses a file that is not the expected one", async () => {
    const model = create({
      weights: [
        {
          minMemory: 0,
          contextSize: 32768,
          file: "model.gguf",
          url: `${filesUrl}/model.gguf`,
          bytes: weights.length,
          sha256: digest(Buffer.from("something else")),
        },
      ],
    });
    model.install(async () => {});
    await vi.waitFor(() => expect(model.status().state).toBe("failed"), {
      timeout: 5000,
    });
    expect(model.status().error).toMatch(/does not match its checksum/);
    expect(existsSync(join(dir, "model.gguf"))).toBe(false);
    expect(existsSync(join(dir, "model.gguf.part"))).toBe(false);
    expect(readLocalModelLaunch(dir)).toBeNull();
  });

  it("uses the owner's own files without a download", async () => {
    const own = join(root, "pack", "llama-test", "llama-server");
    const model = create({
      platform: "unknown-os",
      env: {
        EVERCODE_LOCAL_MODEL_PORT: String(port),
        EVERCODE_LLAMA_SERVER: own,
        EVERCODE_LOCAL_MODEL_FILE: "/models/mine.gguf",
      },
    });
    expect(model.status()).toMatchObject({ available: true, totalBytes: 0 });
    model.install(async () => {});
    const launch = await startWhenInstalled();
    expect(launch.command).toBe("nice");
    expect(launch.args.slice(0, 3)).toEqual(["-n", "10", own]);
    expect(launch.args).toContain("/models/mine.gguf");
    expect(ranges).toHaveLength(0);
  });

  it.each([
    [{ supervised: false }, /npm run serve:real/],
    [{ memory: 2 * GB }, /2\.0 GB/],
    [{ platform: "unknown-os" }, /EVERCODE_LLAMA_SERVER/],
  ])("says why it cannot run: %j", (overrides, reason) => {
    const model = create(overrides);
    expect(model.status()).toMatchObject({ available: false, state: "off" });
    expect(model.status().reason).toMatch(reason);
    expect(() => model.install(async () => {})).toThrow(reason);
  });
});
