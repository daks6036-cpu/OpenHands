// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  agentModel,
  AI_AGENT_CONNECTORS,
  PROVIDER_CATALOG,
  SWARM_PRESETS,
  SWARM_ROLES,
  ensureSkillFrontMatter,
  parseRepoInput,
  providerView,
  resolveSwarmRoles,
  subagentRoster,
} from "../../scripts/evercode-control-plane.mjs";

describe("evercode control plane", () => {
  it("parses the GitHub repository forms the import page accepts", () => {
    expect(parseRepoInput("https://github.com/OpenHands/agent-canvas")).toEqual(
      {
        owner: "OpenHands",
        repo: "agent-canvas",
        url: "https://github.com/OpenHands/agent-canvas",
      },
    );
    expect(parseRepoInput("github.com/foo/bar.git/")).toEqual({
      owner: "foo",
      repo: "bar",
      url: "https://github.com/foo/bar",
    });
    expect(parseRepoInput("foo/bar")).toEqual({
      owner: "foo",
      repo: "bar",
      url: "https://github.com/foo/bar",
    });
    expect(parseRepoInput("https://gitlab.com/foo/bar")).toBeNull();
    expect(parseRepoInput("not a repo")).toBeNull();
  });

  it("lists providers with a real probe endpoint each", () => {
    const ids = PROVIDER_CATALOG.map((entry) => entry.id);
    expect(ids).toContain("openai");
    expect(ids).toContain("anthropic");
    expect(ids).toContain("github");
    expect(ids).toContain("custom");
    for (const entry of PROVIDER_CATALOG) {
      expect(entry).toHaveProperty("probe");
      expect(typeof entry.label).toBe("string");
    }
    // Many providers to pick from, each a distinct id.
    expect(PROVIDER_CATALOG.length).toBeGreaterThanOrEqual(15);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("ships real MCP commands for other coding agents", () => {
    expect(AI_AGENT_CONNECTORS.length).toBeGreaterThanOrEqual(4);
    const keys = AI_AGENT_CONNECTORS.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const entry of AI_AGENT_CONNECTORS) {
      expect(entry.server.transport).toBe("stdio");
      expect(typeof entry.server.command).toBe("string");
      expect(Array.isArray(entry.server.args)).toBe(true);
      expect(typeof entry.binary).toBe("string");
    }
    const claude = AI_AGENT_CONNECTORS.find(
      (entry) => entry.id === "claude-code",
    );
    expect(claude?.server).toMatchObject({
      command: "claude",
      args: ["mcp", "serve"],
    });
  });

  // Checked against LiteLLM: with these names it sends the model name of the
  // provider to the address of the provider.
  it.each([
    ["openai", "gpt-4.1", "openai/gpt-4.1"],
    ["gemini", "gemini-2.5-pro", "gemini/gemini-2.5-pro"],
    ["groq", "openai/gpt-oss-120b", "groq/openai/gpt-oss-120b"],
    ["groq", "groq/llama-3.3-70b-versatile", "groq/llama-3.3-70b-versatile"],
    [
      "openrouter",
      "anthropic/claude-sonnet-4.5",
      "openrouter/anthropic/claude-sonnet-4.5",
    ],
    ["novita", "deepseek/deepseek-v3.1", "novita/deepseek/deepseek-v3.1"],
    ["fireworks", "accounts/x/models/y", "fireworks_ai/accounts/x/models/y"],
    ["huggingface", "openai/gpt-oss-120b", "openai/openai/gpt-oss-120b"],
    ["ollama", "qwen2.5-coder:7b", "openai/qwen2.5-coder:7b"],
    ["custom", "my-model", "openai/my-model"],
    ["custom", "openai/my-model", "openai/my-model"],
    ["github", "", ""],
  ])("names a model of %s for the agent: %s", (provider, model, expected) => {
    expect(agentModel({ provider, model })).toBe(expected);
  });

  it("adds front matter so an uploaded skill is loaded by the agent", () => {
    const added = ensureSkillFrontMatter(
      "pdf-tools",
      "# PDF tools\n\nUse pdftotext.",
      "Read and split PDF files",
    );
    expect(added.startsWith("---\nname: pdf-tools\n")).toBe(true);
    expect(added).toContain("description: Read and split PDF files");
    expect(added).toContain("Use pdftotext.");

    const already = "---\nname: mine\ndescription: kept\n---\n\nBody";
    expect(ensureSkillFrontMatter("mine", already, "ignored")).toBe(already);
  });

  it("ships a large roster of subagents and named team plans", () => {
    // More than twenty real roles, each with a distinct id and focus.
    expect(SWARM_ROLES.length).toBeGreaterThanOrEqual(24);
    const ids = SWARM_ROLES.map((role: { id: string }) => role.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const role of subagentRoster()) {
      expect(role.title.length).toBeGreaterThanOrEqual(2);
      expect(role.focus.length).toBeGreaterThan(10);
    }
    // Plans are distinct and only name roles that exist.
    expect(SWARM_PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(
      new Set(SWARM_PRESETS.map((preset: { id: string }) => preset.id)).size,
    ).toBe(SWARM_PRESETS.length);
    for (const preset of SWARM_PRESETS) {
      expect(preset.description.length).toBeGreaterThan(10);
      for (const id of preset.roles) expect(ids).toContain(id);
    }
    // A plan with two roles and seven workers adds extra passes, not duplicates.
    const plan = resolveSwarmRoles("quick", 7);
    expect(plan).toHaveLength(7);
    expect(plan[0]).toMatchObject({ agent: "implementation", pass: 1 });
    expect(plan[3]).toMatchObject({ agent: "implementation", pass: 2 });
    expect(plan[3].label).toContain("(pass 2)");
    // The team has grown: at least 36 roles and 12 plans, all distinct.
    expect(SWARM_ROLES.length).toBeGreaterThanOrEqual(36);
    expect(SWARM_PRESETS.length).toBeGreaterThanOrEqual(12);
    // Every plan lists each role at most once, so no role is run twice in a plan.
    for (const preset of SWARM_PRESETS) {
      expect(new Set(preset.roles).size).toBe(preset.roles.length);
    }
    // A new role takes its own worker, not a copy of an older one.
    const planned = resolveSwarmRoles("plan-first", 6).map(
      (role: { agent: string }) => role.agent,
    );
    expect(planned).toEqual([
      "planner",
      "researcher",
      "architect",
      "implementation",
      "tests",
      "review",
    ]);
    // Unknown plan falls back to the full roster.
    expect(
      resolveSwarmRoles("missing", 2).map(
        (role: { agent: string }) => role.agent,
      ),
    ).toEqual(["architect", "implementation"]);
  });

  it("offers localhost model servers that need no API key", () => {
    const local = PROVIDER_CATALOG.filter(
      (entry: { local?: boolean }) => entry.local,
    );
    expect(local.length).toBeGreaterThanOrEqual(3);
    for (const entry of local) {
      expect(entry.baseUrl).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):\d+/);
    }
  });

  it("never returns the sealed key in the provider view", () => {
    const view = providerView({
      id: "abc",
      provider: "openai",
      label: "Work key",
      model: "gpt-4.1",
      baseUrl: "https://api.openai.com/v1",
      hint: "sk-1…abcd",
      createdAt: "2026-01-01T00:00:00.000Z",
      sealedKey: "iv.tag.body",
    });
    expect(view).not.toHaveProperty("sealedKey");
    expect(JSON.stringify(view)).not.toContain("iv.tag.body");
  });
});
