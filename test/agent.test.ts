import { expect, test } from "bun:test";
import type { Context } from "@opencode/plugin/promise/plugin";
import { NO_DATA, formatForAgent, type ReportedProviders } from "../src/agent";
import plugin from "../src/index";

const now = Date.parse("2026-01-01T00:00:00Z");
const inMinutes = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

const providers: ReportedProviders = {
  codex: {
    id: "codex",
    label: "Codex",
    updatedAt: now - 2 * 60_000,
    state: {
      status: "ok",
      plan: "Plus",
      windows: [
        { label: "5h", usedPct: 18, resetsAt: inMinutes(134) },
        { label: "7d", usedPct: 46, resetsAt: inMinutes(5400) },
      ],
    },
  },
  claude: {
    id: "claude",
    label: "Claude",
    updatedAt: now,
    limitedUntil: now + 3 * 60_000,
    state: {
      status: "ok",
      windows: [],
      accounts: [
        { label: "jo***@example.com", active: true, windows: [{ label: "5h", usedPct: 36, resetsAt: inMinutes(157) }] },
        { label: "an***@example.org", active: false, windows: [], message: "login required" },
      ],
    },
  },
  glm: { id: "glm", label: "GLM", updatedAt: now, state: { status: "missing" } },
  "opencode-go": { id: "opencode-go", label: "Go", updatedAt: now, state: { status: "error", message: "HTTP 500" } },
  antigravity: {
    id: "antigravity",
    label: "Agy",
    updatedAt: now,
    state: {
      status: "ok",
      windows: [],
      accounts: [
        { label: "Gemini", active: true, windows: [{ label: "7d", usedPct: 65 }, { label: "5h", usedPct: 65 }] },
        { label: "Claude & GPT", active: false, windows: [{ label: "5h", usedPct: 100 }] },
      ],
    },
  },
};

test("the agent gets the quota left per window, per Claude account, and full provider names", () => {
  expect(formatForAgent(providers, now)).toBe(
    [
      "Subscription quota left per provider (percent remaining in each window and time until it resets):",
      "- Codex Plus: 5-hour 82% left, resets in 2h 14m; weekly 54% left, resets in 3d 18h (checked 2m ago)",
      "- Claude (checked just now): Rate limited: these numbers are cached, next check in 3m.",
      "  - jo***@example.com (active): 5-hour 64% left, resets in 2h 37m",
      "  - an***@example.org: login required",
      "- OpenCode Go: error, HTTP 500 (checked just now)",
      "- Antigravity (checked just now):",
      "  - Gemini: 5-hour 35% left; weekly 35% left",
      "  - Claude & GPT: 5-hour 0% left",
      "Not connected: GLM Coding Plan.",
    ].join("\n"),
  );
});

test("nothing connected says so instead of an empty list", () => {
  expect(formatForAgent({ glm: providers.glm }, now)).toBe("No usage provider is connected in OpenCode.");
});

// Plugin storage is shared by every directory's instance; memory is not.
async function setup(storage = new Map<string, unknown>()) {
  const tools: { name: string; execute: () => Promise<{ content: string }> }[] = [];
  const emitted: string[] = [];
  let handlers!: { report: (input: unknown) => Promise<unknown> };
  let onEmit = () => {};
  const ctx = {
    storage: { get: async (key: string) => storage.get(key), set: async (key: string, value: unknown) => void storage.set(key, value) },
    rpc: {
      register: async (_: unknown, value: typeof handlers) => {
        handlers = value;
        return { events: { emit: async (name: string) => void (emitted.push(name), onEmit()) } };
      },
    },
    tool: {
      transform: async (callback: (editor: object) => void) =>
        callback({ namespace: () => {}, add: (tool: (typeof tools)[number]) => tools.push(tool) }),
    },
  } as unknown as Context;
  await plugin.setup(ctx);
  return {
    check: tools.find((tool) => tool.name === "check")!,
    emitted,
    report: (input: unknown) => handlers.report(input),
    setOnEmit: (fn: () => void) => (onEmit = fn),
  };
}

test("usage_check asks the TUI for a refresh and answers with a report sent to another directory's instance", async () => {
  const storage = new Map<string, unknown>();
  const session = await setup(storage);
  const serverDirectory = await setup(storage);
  session.setOnEmit(() => void serverDirectory.report({ providers: { codex: providers.codex } }));
  const result = await session.check.execute();
  expect(session.emitted).toEqual(["refresh"]);
  expect(result.content).toContain("- Codex Plus: 5-hour 82% left");

  // A fresh report needs no second refresh.
  await session.check.execute();
  expect(session.emitted).toEqual(["refresh"]);
});

test("usage_check with no TUI open returns the stored report, or says how to get one", async () => {
  const stored = await setup(new Map([["report", { providers: { codex: providers.codex }, receivedAt: 0 }]]));
  expect((await stored.check.execute()).content).toContain("- Codex Plus");
  const empty = await setup();
  expect((await empty.check.execute()).content).toBe(NO_DATA);
}, 20_000);
