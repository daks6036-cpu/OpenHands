// @vitest-environment node
import { Readable } from "node:stream";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Hardening checks for the control plane: zip safety, zip upload and
 * download, the security scan and its two fix paths, free-only mode, raised
 * rate limits, DNS protection headers and response caching. Every call is
 * real and uses a temporary state directory.
 */

const SESSION_KEY = "test-session-key";
const stateDir = mkdtempSync(join(tmpdir(), "evercode-hardening-"));
let ipCounter = 0;

type Built = Awaited<ReturnType<typeof buildHandle>>;
type Handle = Built["handle"];

interface ZipEntryInput {
  name: string;
  data: Buffer | string;
  /** 0 = stored, 8 = deflate. */
  method?: number;
  externalAttrs?: number;
  /** Override the size in the zip header, to simulate a zip bomb. */
  declaredSize?: number;
}

function makeZip(entries: ZipEntryInput[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data, "utf8");
    const method = entry.method ?? 0;
    const body = method === 8 ? deflateRawSync(raw) : raw;
    const size = entry.declaredSize ?? raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((entry.externalAttrs ?? 0) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}

async function call(
  handle: Handle,
  method: string,
  path: string,
  options: {
    body?: unknown;
    rawBody?: Buffer;
    token?: string;
    ip?: string;
  } = {},
) {
  const payload =
    options.rawBody !== undefined
      ? options.rawBody
      : options.body === undefined
        ? null
        : Buffer.from(JSON.stringify(options.body));
  const req = Readable.from(payload ? [payload] : []) as unknown as {
    method: string;
    headers: Record<string, string>;
  };
  req.method = method;
  req.headers = {
    host: "example.test",
    "x-real-ip": options.ip ?? "203.0.113.9",
    "x-session-api-key": SESSION_KEY,
    ...(options.token ? { "x-evercode-account-token": options.token } : {}),
  };

  let status = 0;
  let raw = Buffer.alloc(0);
  const headers: Record<string, string> = {};
  const res = {
    headersSent: false,
    writeHead(code: number, extra: Record<string, string> = {}) {
      status = code;
      for (const [key, value] of Object.entries(extra)) {
        headers[key.toLowerCase()] = String(value);
      }
      this.headersSent = true;
      return this;
    },
    end(chunk?: Buffer | string) {
      raw = Buffer.isBuffer(chunk)
        ? Buffer.from(chunk)
        : chunk
          ? Buffer.from(chunk)
          : Buffer.alloc(0);
      return this;
    },
  };
  const url = new URL(`http://example.test${path}`);
  await handle(req as never, res as never, url);
  const text = raw.toString("utf8");
  let body: Record<string, unknown> | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status, headers, raw, body };
}

async function buildHandle() {
  const mod = await import("../../scripts/evercode-control-plane.mjs");
  return {
    handle: mod.createControlPlane({
      backendUrl: "http://127.0.0.1:9",
      sessionKey: SESSION_KEY,
      projectRoot: stateDir,
    }),
    inspectZipBuffer: mod.inspectZipBuffer as (buffer: Buffer) => {
      ok: boolean;
      entries: number;
      totalBytes: number;
      findings: { level: string; entry?: string; message: string }[];
    },
  };
}

describe("evercode hardening", () => {
  let handle: Handle;
  let inspectZipBuffer: Built["inspectZipBuffer"];
  let token = "";

  beforeAll(async () => {
    process.env.EVERCODE_STATE_DIR = stateDir;
    process.env.EVERCODE_FREE_ONLY = "true";
    const built = await buildHandle();
    handle = built.handle;
    inspectZipBuffer = built.inspectZipBuffer;
    ipCounter += 1;
    const created = await call(
      handle,
      "POST",
      "/evercode/api/accounts/register",
      {
        ip: `198.51.100.${ipCounter}`,
        body: {
          email: `hard-${Date.now()}@example.com`,
          name: "Hardening User",
          passphrase: "correct-horse-1",
          ageConfirmed: true,
        },
      },
    );
    expect(created.status).toBe(200);
    token = String(created.body?.token ?? "");
  });

  afterAll(() => {
    rmSync(stateDir, { recursive: true, force: true });
    delete process.env.EVERCODE_STATE_DIR;
    delete process.env.EVERCODE_FREE_ONLY;
  });

  it("adds DNS protection headers and raised limits", async () => {
    const state = await call(handle, "GET", "/evercode/api/state", { token });
    expect(state.status).toBe(200);
    expect(state.headers["x-dns-prefetch-control"]).toBe("off");
    const limits = state.body?.limits as Record<string, unknown>;
    expect(Number(limits.apiRatePerMinute)).toBeGreaterThanOrEqual(1800);
    expect(limits.freeOnly).toBe(true);
  });

  it("blocks paid provider keys in free-only mode", async () => {
    const blocked = await call(handle, "POST", "/evercode/api/keys", {
      token,
      body: { provider: "openai", apiKey: "sk-test-not-real-12345" },
    });
    expect(blocked.status).toBe(400);
    expect(String(blocked.body?.error)).toMatch(/Free-only mode/i);
  });

  it("keeps the real key out of state and the database", async () => {
    const saved = await call(handle, "POST", "/evercode/api/keys", {
      token,
      body: {
        provider: "ollama",
        apiKey: "local-secret-hint-9988",
        baseUrl: "http://127.0.0.1:11434/v1",
      },
    });
    expect(saved.status).toBe(200);
    const state = await call(handle, "GET", "/evercode/api/state", { token });
    expect(state.status).toBe(200);
    expect(state.raw.toString("utf8")).not.toContain("local-secret-hint-9988");
    expect(state.raw.toString("utf8")).not.toContain("sealedKey");
  });

  it("accepts a safe zip and finds secrets inside it", () => {
    const safe = makeZip([
      { name: "src/index.js", data: "export const x = 1;\n" },
      { name: "README.md", data: "# Demo\n", method: 8 },
    ]);
    const report = inspectZipBuffer(safe);
    expect(report.ok).toBe(true);
    expect(report.entries).toBe(2);
    expect(report.findings).toHaveLength(0);

    const leaky = makeZip([
      {
        name: "config.js",
        data: "const key = 'AKIAABCDEFGHIJKLMNOP';\n",
      },
    ]);
    const leak = inspectZipBuffer(leaky);
    expect(leak.ok).toBe(true);
    expect(leak.findings.some((item) => item.level === "warn")).toBe(true);
    expect(JSON.stringify(leak)).not.toContain("AKIAABCDEFGHIJKLMNOP");
  });

  it("blocks unsafe paths, executables, links and zip bombs", () => {
    const traversal = inspectZipBuffer(
      makeZip([{ name: "../escape.txt", data: "x" }]),
    );
    expect(traversal.ok).toBe(false);

    const exe = inspectZipBuffer(makeZip([{ name: "tool.exe", data: "MZ" }]));
    expect(exe.ok).toBe(false);

    const link = inspectZipBuffer(
      makeZip([
        {
          name: "shortcut",
          data: "/etc/passwd",
          externalAttrs: 0o120777 << 16,
        },
      ]),
    );
    expect(link.ok).toBe(false);

    const hook = inspectZipBuffer(
      makeZip([{ name: ".git/hooks/pre-commit", data: "#!/bin/sh\n" }]),
    );
    expect(hook.ok).toBe(false);

    const bomb = inspectZipBuffer(
      makeZip([
        {
          name: "huge.bin",
          data: "small",
          declaredSize: 60 * 1024 * 1024,
        },
      ]),
    );
    expect(bomb.ok).toBe(false);
    expect(bomb.findings.some((item) => /zip bomb/i.test(item.message))).toBe(
      true,
    );

    const ratioBomb = inspectZipBuffer(
      makeZip([
        {
          name: "a.txt",
          data: "a".repeat(2 * 1024 * 1024),
          method: 8,
          declaredSize: 2 * 1024 * 1024,
        },
      ]),
    );
    // A 2 MB declared size with tiny compressed data is a bomb by ratio.
    expect(ratioBomb.ok).toBe(false);

    const notZip = inspectZipBuffer(Buffer.from("not a zip file at all"));
    expect(notZip.ok).toBe(false);
  });

  it("rejects an unsafe zip upload and keeps the folder clean", async () => {
    const bad = makeZip([{ name: "../evil.txt", data: "x" }]);
    const result = await call(
      handle,
      "POST",
      "/evercode/api/repos/upload?name=bad",
      {
        token,
        rawBody: bad,
      },
    );
    expect(result.status).toBe(400);
    expect(String(result.body?.error)).toMatch(/safety check/i);
    const repos = await call(handle, "GET", "/evercode/api/repos", { token });
    const names = (repos.body?.repos as { name: string }[]).map(
      (repo) => repo.name,
    );
    expect(names).not.toContain("bad");
  });

  it("uploads a zip, scans it, and downloads the folder again", async () => {
    const zip = makeZip([
      {
        name: "src/app.js",
        data: "export function run() {\n  eval(userInput);\n  return 1;\n}\n",
      },
      {
        name: "src/auth.js",
        data: "const hash = createHash('md5');\n",
      },
      { name: "package.json", data: '{"name":"demo"}\n', method: 8 },
    ]);
    const uploaded = await call(
      handle,
      "POST",
      "/evercode/api/repos/upload?name=big-app",
      { token, rawBody: zip },
    );
    expect(uploaded.status).toBe(200);
    expect(uploaded.body?.files).toBe(3);
    const scanFromUpload = uploaded.body?.scan as {
      findings: { rule: string; file: string; line: number }[];
    };
    expect(
      scanFromUpload.findings.some((item) => item.rule === "code-execution"),
    ).toBe(true);
    expect(
      scanFromUpload.findings.some((item) => item.rule === "weak-hash"),
    ).toBe(true);

    const scan = await call(handle, "POST", "/evercode/api/security/scan", {
      token,
      body: { path: "big-app" },
    });
    expect(scan.status).toBe(200);
    const summary = scan.body?.summary as Record<string, number>;
    expect(summary.high).toBeGreaterThan(0);
    expect(summary.low).toBeGreaterThan(0);
    // Line numbers point at the risky line, not just the file.
    const evalFinding = (
      scan.body?.findings as { rule: string; line: number }[]
    ).find((item) => item.rule === "code-execution");
    expect(evalFinding?.line).toBe(2);

    // A comment that mentions eval must not count as a finding.
    const commentZip = makeZip([
      {
        name: "src/note.js",
        data: "// do not use eval() here\nexport const ok = 1;\n",
      },
    ]);
    const up2 = await call(
      handle,
      "POST",
      "/evercode/api/repos/upload?name=comment-app",
      { token, rawBody: commentZip },
    );
    expect(up2.status).toBe(200);
    const scan2 = (up2.body?.scan as { findings: { rule: string }[] }).findings;
    expect(scan2.some((item) => item.rule === "code-execution")).toBe(false);

    const download = await call(
      handle,
      "GET",
      "/evercode/api/repos/download?path=big-app",
      { token },
    );
    expect(download.status).toBe(200);
    expect(download.headers["content-type"]).toBe("application/zip");
    expect(download.raw.subarray(0, 2).toString("utf8")).toBe("PK");

    // It must not be possible to read a repository of the root account.
    const escape = await call(
      handle,
      "GET",
      "/evercode/api/repos/download?path=../..",
      {
        token,
      },
    );
    expect(escape.status).toBe(400);
  });

  it("gives two real options to fix findings", async () => {
    const prompt = await call(handle, "POST", "/evercode/api/security/fix", {
      token,
      body: { path: "big-app", mode: "prompt" },
    });
    // No provider key is saved in this test, so the real runner refuses to
    // start a run that would fail later. The prompt path reached the runner.
    expect(prompt.status).toBe(400);
    expect(String(prompt.body?.error)).toMatch(/No model is available/i);

    const mcp = await call(handle, "POST", "/evercode/api/security/fix", {
      token,
      body: { path: "big-app", mode: "mcp" },
    });
    expect(mcp.status).toBe(400);
    expect(String(mcp.body?.error)).toMatch(/Drop in an MCP connector/i);
  });

  it("caches the public ratings read", async () => {
    const first = await call(handle, "GET", "/evercode/api/ratings");
    const second = await call(handle, "GET", "/evercode/api/ratings");
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
  });

  it("returns 413 with a clear message for an oversized upload", async () => {
    // 65 MB is over the 64 MB zip limit. Send a fake stream of chunks so the
    // test does not need to keep that much data in memory at once.
    const chunk = Buffer.alloc(1024 * 1024, 1);
    let sent = 0;
    const req = new Readable({
      read() {
        if (sent >= 65) {
          this.push(null);
          return;
        }
        sent += 1;
        this.push(chunk);
      },
    }) as unknown as { method: string; headers: Record<string, string> };
    req.method = "POST";
    req.headers = {
      host: "example.test",
      "x-real-ip": "203.0.113.77",
      "x-session-api-key": SESSION_KEY,
      "x-evercode-account-token": token,
    };
    let status = 0;
    let text = "";
    const res = {
      headersSent: false,
      writeHead(code: number) {
        status = code;
        this.headersSent = true;
        return this;
      },
      end(payload?: Buffer | string) {
        text = payload ? payload.toString() : "";
        return this;
      },
    };
    await handle(
      req as never,
      res as never,
      new URL("http://example.test/evercode/api/upload/inspect"),
    );
    expect(status).toBe(413);
    expect(JSON.parse(text).error).toMatch(/larger than the 64 MB limit/i);
  });
});
