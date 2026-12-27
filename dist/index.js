// @bun
// src/index.ts
import { Plugin } from "@opencode/plugin";

// src/format.ts
function renderBar(usedPct, width = 10) {
  const clamped = Math.min(100, Math.max(0, usedPct));
  const filled = Math.round(clamped / 100 * width);
  return "\u2501".repeat(filled) + "\u2500".repeat(width - filled);
}
function formatReset(resetsAt, now = Date.now()) {
  if (!resetsAt)
    return "";
  const target = Date.parse(resetsAt);
  if (!Number.isFinite(target) || target <= now)
    return "";
  return formatDuration(target - now);
}
function formatDuration(ms) {
  const totalMinutes = Math.max(0, Math.round(ms / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor(totalMinutes % 1440 / 60);
  const minutes = totalMinutes % 60;
  if (days > 0)
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0)
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}
function truncate(value, max) {
  return value.length > max ? `${value.slice(0, max - 1)}\u2026` : value;
}
function shortStatus(message) {
  if (!message)
    return "not connected";
  if (/HTTP 429|rate limit/i.test(message)) {
    const wait = message.match(/retry in (\d+[ms])/i)?.[1];
    return wait ? `rate limited (${wait})` : "rate limited";
  }
  if (/no subscription|entitlement|forbidden|HTTP 403/i.test(message))
    return "no subscription";
  if (/HTTP 401|unauthorized|expired/i.test(message))
    return "login required";
  if (/timed out|timeout/i.test(message))
    return "timeout";
  if (/No .* token|connect|env/i.test(message))
    return "not connected";
  return truncate(message, 24);
}

// src/options.ts
var PROVIDER_IDS = ["codex", "claude", "glm", "opencode-go", "antigravity"];
var DEFAULT_REFRESH_MS = 60000;
var MIN_REFRESH_MS = 15000;
function bool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}
function text(value) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function parseOptions(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  const refresh = input["refreshMs"];
  const providers = input["providers"] && typeof input["providers"] === "object" ? input["providers"] : {};
  return {
    refreshMs: typeof refresh === "number" && Number.isFinite(refresh) ? Math.max(MIN_REFRESH_MS, refresh) : DEFAULT_REFRESH_MS,
    sidebar: bool(input["sidebar"], true),
    footer: bool(input["footer"], true),
    home: bool(input["home"], true),
    providers: Object.fromEntries(PROVIDER_IDS.map((id) => [id, bool(providers[id], true)])),
    goApiKey: text(input["goApiKey"]) ?? text(input["apiKey"]),
    goBaseUrl: text(input["goBaseUrl"]),
    claudeUserAgent: text(input["claudeUserAgent"]),
    agyPath: text(input["agyPath"]),
    log: bool(input["log"], false)
  };
}

// src/agent.ts
var NO_DATA = "No usage data yet. The OpenCode TUI fetches it: open the TUI with the opencode-usage plugin, then try again.";
var NAMES = {
  codex: "Codex",
  claude: "Claude",
  glm: "GLM Coding Plan",
  "opencode-go": "OpenCode Go",
  antigravity: "Antigravity"
};
var WINDOW_NAMES = { "5h": "5-hour", "7d": "weekly", "30d": "monthly", "1m": "monthly" };
function windowText(window, now) {
  const left = Math.round(Math.min(100, Math.max(0, 100 - window.usedPct)));
  const reset = formatReset(window.resetsAt, now);
  return `${WINDOW_NAMES[window.label] ?? window.label} ${left}% left${reset ? `, resets in ${reset}` : ""}`;
}
var WINDOW_ORDER = { "5h": 0, "7d": 1, "30d": 2, "1m": 2 };
function windowsText(windows, now) {
  return [...windows].sort((a, b) => (WINDOW_ORDER[a.label] ?? 9) - (WINDOW_ORDER[b.label] ?? 9)).map((window) => windowText(window, now)).join("; ");
}
function accountText(account, now, showActive) {
  const name = `${account.label}${showActive && account.active ? " (active)" : ""}`;
  return account.windows.length > 0 ? `  - ${name}: ${windowsText(account.windows, now)}` : `  - ${name}: ${account.message ?? "no data"}`;
}
function providerText(snapshot, now) {
  const state = snapshot.state;
  const elapsed = now - snapshot.updatedAt;
  const age = !snapshot.updatedAt ? "" : elapsed < 60000 ? " (checked just now)" : ` (checked ${formatDuration(elapsed)} ago)`;
  const limited = snapshot.limitedUntil && snapshot.limitedUntil > now ? ` Rate limited: these numbers are cached, next check in ${formatDuration(snapshot.limitedUntil - now)}.` : "";
  if (state.status === "error")
    return `- ${NAMES[snapshot.id]}: error, ${state.message}${age}`;
  if (state.status === "missing")
    return `- ${NAMES[snapshot.id]}: not connected`;
  const name = `${NAMES[snapshot.id]}${state.plan ? ` ${state.plan}` : ""}`;
  if (state.accounts && state.accounts.length > 1)
    return [`- ${name}${age}:${limited}`, ...state.accounts.map((account) => accountText(account, now, snapshot.id === "claude"))].join(`
`);
  return `- ${name}: ${windowsText(state.windows, now) || "no quota windows"}${age}${limited}`;
}
function formatForAgent(providers, now = Date.now()) {
  const snapshots = PROVIDER_IDS.flatMap((id) => providers[id] ? [providers[id]] : []);
  const connected = snapshots.filter((snapshot) => snapshot.state.status !== "missing");
  if (connected.length === 0)
    return "No usage provider is connected in OpenCode.";
  const missing = snapshots.filter((snapshot) => snapshot.state.status === "missing").map((snapshot) => NAMES[snapshot.id]);
  return [
    "Subscription quota left per provider (percent remaining in each window and time until it resets):",
    ...connected.map((snapshot) => providerText(snapshot, now)),
    ...missing.length ? [`Not connected: ${missing.join(", ")}.`] : []
  ].join(`
`);
}

// src/rpc.ts
import { Rpc } from "@opencode/plugin/rpc";
var UsageRpc = Rpc.define({
  id: "usage",
  methods: {
    report: {
      input: {
        type: "object",
        properties: { providers: { type: "object" } },
        required: ["providers"]
      },
      output: { type: "object", properties: {} }
    }
  },
  events: {
    refresh: { schema: { type: "object", properties: {} } }
  }
});

// src/index.ts
var FRESH_MS = 60000;
var REFRESH_WAIT_MS = 8000;
var REFRESH_POLL_MS = 250;
var index_default = Plugin.define({
  id: "usage",
  async setup(ctx) {
    const read = () => ctx.storage.get("report").catch(() => {
      return;
    });
    const rpc = await ctx.rpc.register(UsageRpc, {
      report: async (input) => {
        const report = { providers: input.providers, receivedAt: Date.now() };
        await ctx.storage.set("report", JSON.parse(JSON.stringify(report)));
        return {};
      }
    });
    const refreshed = async () => {
      const asked = Date.now();
      await rpc.events.emit("refresh", {});
      while (Date.now() - asked < REFRESH_WAIT_MS) {
        await Bun.sleep(REFRESH_POLL_MS);
        const report = await read();
        if (report && report.receivedAt >= asked)
          return report;
      }
      return read();
    };
    await ctx.tool.transform((editor) => {
      editor.namespace({ name: "usage", description: "Subscription usage limits of the user's AI providers" });
      editor.add({
        name: "check",
        description: [
          "Check how much of the user's subscription quota is left for Codex, Claude, GLM Coding Plan, OpenCode Go",
          "and Antigravity: the percent remaining in each window (5-hour, weekly, monthly), when it resets, and each",
          "Claude account separately. Use it before long or expensive work, to choose a provider or account with quota",
          "left, or when the user asks about usage or limits."
        ].join(" "),
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "usage" },
        execute: async () => {
          const stored = await read();
          const report = stored && Date.now() - stored.receivedAt <= FRESH_MS ? stored : await refreshed();
          return { content: report ? formatForAgent(report.providers) : NO_DATA };
        }
      });
    });
  }
});
export {
  index_default as default
};
