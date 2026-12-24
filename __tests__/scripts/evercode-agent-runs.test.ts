// @vitest-environment node
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { server as mswServer } from "#/mocks/node";

/**
 * Loops, swarms and model selection against a stand-in Agent Server over real
 * HTTP: what is sent to it, and what is read back.
 */

const SESSION_KEY = "test-session-key";
const stateDir = mkdtempSync(join(tmpdir(), "evercode-loop-runs-"));

type StartBody = {
  agent?: unknown;
  agent_settings?: Record<string, unknown>;
  confirmation_policy: { kind: string };
  initial_message: { content: { text: string }[] };
  workspace: { working_dir: string };
};

const starts: StartBody[] = [];
const interrupted: string[] = [];
const requests: { method?: string; path: string; body: unknown }[] = [];
let failStatusReads = 0;
let status = "finished";
let settings: Record<string, unknown> = {};
let misc: Record<string, unknown> = {};
let activeProfile = "";
let backend: Server;
let front: Server;
let backendUrl = "";
let base = "";
let token = "";

const listen = (server: Server) =>
  new Promise<string>((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    );
  });

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${base}/evercode/api${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-session-api-key": SESSION_KEY,
      "x-evercode-account-token": token,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function startControlPlane() {
  const { createControlPlane } =
    await import("../../scripts/evercode-control-plane.mjs");
  const handle = createControlPlane({
    backendUrl,
    sessionKey: SESSION_KEY,
    projectRoot: stateDir,
  });
  front = createServer((req, res) => {
    void handle(req, res, new URL(req.url ?? "/", "http://127.0.0.1"));
  });
  base = await listen(front);
}

async function firstLoop() {
  return (await call("GET", "/state")).body.loops[0];
}

describe("evercode loop and swarm runs", () => {
  beforeAll(async () => {
    mswServer.close();
    backend = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const reply = (code: number, value: unknown) => {
          res.writeHead(code, { "content-type": "application/json" });
          res.end(JSON.stringify(value));
        };
        const path = (req.url ?? "").split("?")[0];
        requests.push({
          method: req.method,
          path,
          body: raw ? JSON.parse(raw) : null,
        });
        // Stands in for a local model server too.
        if (path === "/v1/models") return reply(200, { data: [{ id: "m" }] });
        if (path === "/api/profiles") {
          return reply(200, {
            profiles: activeProfile
              ? [{ name: activeProfile, api_key_set: true }]
              : [],
            active_profile: activeProfile || null,
          });
        }
        if (path === "/api/settings" && req.method === "GET") {
          const plain = req.headers["x-expose-secrets"] === "plaintext";
          return reply(
            200,
            plain ? settings : { agent_settings: {}, misc_settings: misc },
          );
        }
        if (path === "/api/conversations" && req.method === "POST") {
          starts.push(JSON.parse(raw));
          return reply(201, { id: `conversation-${starts.length}` });
        }
        if (path.endsWith("/interrupt")) {
          interrupted.push(path.split("/")[3]);
          return reply(200, { success: true });
        }
        if (path.endsWith("/agent_final_response")) {
          return reply(200, { response: "All checks pass" });
        }
        if (failStatusReads > 0) {
          failStatusReads -= 1;
          return reply(503, { detail: "busy" });
        }
        return reply(200, { execution_status: status });
      });
    });
    vi.stubEnv("EVERCODE_STATE_DIR", stateDir);
    vi.stubEnv("EVERCODE_LOOP_POLL_MS", "20");
    backendUrl = await listen(backend);
    // The free model is "installed" with the stand-in as its server.
    vi.stubEnv("EVERCODE_RUNS_LOCAL_MODEL", "1");
    vi.stubEnv("EVERCODE_LOCAL_MODEL_PORT", new URL(backendUrl).port);
    vi.stubEnv("EVERCODE_LLAMA_SERVER", "/opt/llama-server");
    vi.stubEnv("EVERCODE_LOCAL_MODEL_FILE", "/opt/model.gguf");
    await startControlPlane();
    token = (await call("POST", "/accounts/guest", {})).body.token;
  });

  afterAll(() => {
    backend.close();
    front.close();
    vi.unstubAllEnvs();
    mswServer.listen({ onUnhandledFrame: "bypass" });
    rmSync(stateDir, { recursive: true, force: true });
  });

  it("says what is missing when no model is set up", async () => {
    await call("POST", "/loops", { goal: "Keep improving", runNow: true });
    await vi.waitFor(async () =>
      expect((await firstLoop()).lastError).toMatch(/No model is available/),
    );
    expect(starts).toHaveLength(0);
    await call("DELETE", `/loops/${(await firstLoop()).id}`);
  });

  it("runs with work tools, no approval step and the app's own model", async () => {
    settings = {
      llm_api_key_is_set: true,
      agent_settings: {
        agent_kind: "openhands",
        llm: { model: "gpt-test", api_key: "real-key" },
        mcp_config: { tracker: { env: { TOKEN: "real-token" } } },
      },
    };
    const { body } = await call("POST", "/loops", {
      goal: "Keep improving",
      runNow: true,
    });
    await vi.waitFor(async () =>
      expect((await firstLoop()).lastReport).toBe("All checks pass"),
    );

    const [start] = starts;
    // `agent` would create an agent without a terminal or a file editor.
    expect(start.agent).toBeUndefined();
    expect(start.agent_settings).toEqual(settings.agent_settings);
    expect(start.confirmation_policy).toEqual({ kind: "NeverConfirm" });
    expect(start.workspace.working_dir).toContain(`loop-${body.loop.id}`);

    await call("POST", `/loops/${body.loop.id}/run`);
    await vi.waitFor(() => expect(starts).toHaveLength(2));
    expect(starts[1].initial_message.content[0].text).toContain(
      "All checks pass",
    );
  });

  it("lists the loops of the account", async () => {
    const { status: code, body } = await call("GET", "/loops");
    expect(code).toBe(200);
    expect(body.loops).toEqual((await call("GET", "/state")).body.loops);
    expect(body.loops[0]).toMatchObject({ goal: "Keep improving" });
  });

  it("works in the folder it is given, and refuses one that does not exist", async () => {
    const before = starts.length;
    const { body } = await call("POST", "/loops", {
      goal: "Fix the tests",
      folder: stateDir,
      runNow: true,
    });
    await vi.waitFor(() => expect(starts).toHaveLength(before + 1));
    expect(starts[before].workspace.working_dir).toBe(stateDir);
    expect(body.loop.folder).toBe(stateDir);
    await call("DELETE", `/loops/${body.loop.id}`);

    for (const folder of [join(stateDir, "missing"), "relative/path"]) {
      const refused = await call("POST", "/loops", { goal: "Fix it", folder });
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(refused.body.message ?? refused.body.error).toMatch(
        /does not exist/,
      );
    }
    expect((await call("GET", "/loops")).body.loops).toHaveLength(1);
  });

  it("interrupts the running conversation when a loop is stopped", async () => {
    status = "running";
    const loop = await firstLoop();
    await vi.waitFor(async () => {
      const again = await call("POST", `/loops/${loop.id}/run`);
      expect(again.status).toBe(200);
    });
    await vi.waitFor(async () =>
      expect((await firstLoop()).running).toBe(true),
    );
    const { lastConversationId } = await firstLoop();
    await call("DELETE", `/loops/${loop.id}`);
    expect(interrupted).toContain(lastConversationId);
    expect((await call("GET", "/state")).body.loops).toHaveLength(0);
    status = "finished";
  });

  it("does not fail a swarm worker because one status request failed", async () => {
    failStatusReads = 1;
    const before = starts.length;
    const { body } = await call("POST", "/swarm", {
      goal: "Check the app",
      workers: 1,
    });
    expect(starts[before].agent_settings).toEqual(settings.agent_settings);
    await vi.waitFor(
      async () => {
        const { run } = (await call("GET", `/swarm/${body.run.id}`)).body;
        expect(run.status).toBe("finished");
        expect(run.workers[0]).toMatchObject({ status: "done", error: null });
      },
      { timeout: 12_000, interval: 200 },
    );
  }, 15_000);

  it("uses the first working key for chats, and keeps a model that is set", async () => {
    const key = (baseUrl: string) => ({
      provider: "llamacpp",
      apiKey: "sk-first",
      baseUrl,
      model: "m",
    });
    const activations = () =>
      requests.filter(({ path }) => path.endsWith("/activate"));
    requests.length = 0;

    const broken = await call("POST", "/keys", key("http://127.0.0.1:1/v1"));
    expect(broken.body).toMatchObject({ applied: false });
    expect(activations()).toHaveLength(0);

    const first = await call("POST", "/keys", key(`${backendUrl}/v1`));
    expect(first.body).toMatchObject({ applied: true, health: { ok: true } });
    expect(activations()).toHaveLength(1);

    activeProfile = "chosen-in-settings";
    const second = await call("POST", "/keys", key(`${backendUrl}/v1`));
    expect(second.body).toMatchObject({ applied: false });
    expect(activations()).toHaveLength(1);

    // "Test" asks the provider again, and not the answer it has from before.
    const probes = () => requests.filter(({ path }) => path === "/v1/models");
    const before = probes().length;
    await call("POST", `/keys/${second.body.provider.id}/test`);
    await call("POST", `/keys/${second.body.provider.id}/test`);
    expect(probes()).toHaveLength(before + 2);

    activeProfile = "";
    for (const { body } of [broken, second]) {
      await call("DELETE", `/keys/${body.provider.id}`);
    }
  });

  it("sets up the free model for a guest without a key", async () => {
    const { body: before } = await call("GET", "/local-model");
    expect(before).toMatchObject({ available: true, state: "off" });
    // Its key is made by the server; nobody can type one.
    const typed = { provider: "free-model", apiKey: "sk-mine" };
    expect((await call("POST", "/keys", typed)).status).toBe(400);

    requests.length = 0;
    await call("POST", "/local-model");
    await vi.waitFor(async () =>
      expect((await call("GET", "/local-model")).body.state).toBe("ready"),
    );
    const [profile, activate] = requests.filter(
      ({ method, path }) =>
        method === "POST" && path.startsWith("/api/profiles/"),
    );
    expect(profile.path).toMatch(/^\/api\/profiles\/free-model-/);
    const { llm } = profile.body as { llm: Record<string, unknown> };
    expect(llm).toMatchObject({
      model: "openai/qwen3.5-4b",
      base_url: `${backendUrl}/v1`,
      timeout: 3600,
      max_output_tokens: 4096,
    });
    // The Agent Server refuses a model with a smaller context.
    expect(llm.max_input_tokens).toBeGreaterThanOrEqual(16384);
    expect(activate.path).toBe(`${profile.path}/activate`);

    const { providers, providerCatalog, localProviders } = (
      await call("GET", "/state")
    ).body;
    expect(providers).toHaveLength(1);
    for (const list of [providerCatalog, localProviders]) {
      expect(list.map((item: { id: string }) => item.id)).not.toContain(
        "free-model",
      );
    }
    await call("DELETE", `/keys/${providers[0].id}`);
  });

  it("selects a model through an encrypted profile, and removes it with its key", async () => {
    const saved = await call("POST", "/keys", {
      provider: "llamacpp",
      apiKey: "sk-secret",
      baseUrl: `${backendUrl}/v1`,
      model: "m",
    });
    requests.length = 0;
    const { body } = await call("POST", "/route", {});
    expect(body).toMatchObject({ ok: true, applied: true });

    const writes = requests.filter(({ method }) => method !== "GET");
    const { id } = saved.body.provider;
    const profile = `/api/profiles/llamacpp-${id.slice(0, 8)}`;
    expect(writes).toEqual([
      {
        method: "POST",
        path: profile,
        body: {
          llm: {
            model: "openai/m",
            api_key: "sk-secret",
            base_url: `${backendUrl}/v1`,
            // A model on a slow computer needs more than the usual 5 minutes.
            timeout: 3600,
          },
        },
      },
      { method: "POST", path: `${profile}/activate`, body: null },
    ]);

    activeProfile = profile.split("/").pop()!;
    requests.length = 0;
    await call("DELETE", `/keys/${id}`);
    expect(requests.filter(({ method }) => method !== "GET")).toEqual([
      {
        method: "PATCH",
        path: "/api/settings",
        body: { agent_settings_diff: { llm: { api_key: null } } },
      },
      { method: "DELETE", path: profile, body: null },
    ]);
  });

  it("brings back each account's own loops and swarms after a restart", async () => {
    const first = token;
    await call("POST", "/loops", { goal: "Watch the build", workers: 1 });
    const second = (await call("POST", "/accounts/guest", {})).body.token;
    token = second;
    await call("POST", "/swarm", { goal: "Second account", workers: 1 });

    front.close();
    vi.resetModules();
    misc = { llm_api_key: "sk-left-by-an-old-version", theme: "dark" };
    requests.length = 0;
    await startControlPlane();

    const goals = async () => {
      const { loops, swarms } = (await call("GET", "/state")).body;
      return [...loops, ...swarms].map((item: { goal: string }) => item.goal);
    };
    await vi.waitFor(async () =>
      expect(await goals()).toEqual(["Second account"]),
    );
    token = first;
    await vi.waitFor(async () =>
      expect(await goals()).toEqual(["Watch the build", "Check the app"]),
    );

    // The old copy of the key is cleared; other settings are not touched.
    expect(requests).toContainEqual({
      method: "PATCH",
      path: "/api/settings",
      body: {
        misc_settings_diff: {
          llm_model: null,
          llm_api_key: null,
          llm_base_url: null,
        },
      },
    });
  });
});
