import { formatDuration, formatReset } from "./format";
import { PROVIDER_IDS } from "./options";
import type { ClaudeAccountUsage, ProviderId, ProviderSnapshot, UsageWindow } from "./sources/types";

export type ReportedProviders = Partial<Record<ProviderId, ProviderSnapshot>>;

export const NO_DATA =
  "No usage data yet. The OpenCode TUI fetches it: open the TUI with the opencode-usage plugin, then try again.";

// The sidebar's short labels ("Go", "Agy") are too terse for the agent.
const NAMES: Record<ProviderId, string> = {
  codex: "Codex",
  claude: "Claude",
  glm: "GLM Coding Plan",
  "opencode-go": "OpenCode Go",
  antigravity: "Antigravity",
};

const WINDOW_NAMES: Record<string, string> = { "5h": "5-hour", "7d": "weekly", "30d": "monthly", "1m": "monthly" };

function windowText(window: UsageWindow, now: number): string {
  const left = Math.round(Math.min(100, Math.max(0, 100 - window.usedPct)));
  const reset = formatReset(window.resetsAt, now);
  return `${WINDOW_NAMES[window.label] ?? window.label} ${left}% left${reset ? `, resets in ${reset}` : ""}`;
}

const WINDOW_ORDER: Record<string, number> = { "5h": 0, "7d": 1, "30d": 2, "1m": 2 };

function windowsText(windows: readonly UsageWindow[], now: number): string {
  return [...windows]
    .sort((a, b) => (WINDOW_ORDER[a.label] ?? 9) - (WINDOW_ORDER[b.label] ?? 9))
    .map((window) => windowText(window, now))
    .join("; ");
}

function accountText(account: ClaudeAccountUsage, now: number, showActive: boolean): string {
  const name = `${account.label}${showActive && account.active ? " (active)" : ""}`;
  return account.windows.length > 0
    ? `  - ${name}: ${windowsText(account.windows, now)}`
    : `  - ${name}: ${account.message ?? "no data"}`;
}

function providerText(snapshot: ProviderSnapshot, now: number): string {
  const state = snapshot.state;
  const elapsed = now - snapshot.updatedAt;
  const age = !snapshot.updatedAt ? "" : elapsed < 60_000 ? " (checked just now)" : ` (checked ${formatDuration(elapsed)} ago)`;
  const limited =
    snapshot.limitedUntil && snapshot.limitedUntil > now
      ? ` Rate limited: these numbers are cached, next check in ${formatDuration(snapshot.limitedUntil - now)}.`
      : "";
  if (state.status === "error") return `- ${NAMES[snapshot.id]}: error, ${state.message}${age}`;
  if (state.status === "missing") return `- ${NAMES[snapshot.id]}: not connected`;
  const name = `${NAMES[snapshot.id]}${state.plan ? ` ${state.plan}` : ""}`;
  // Claude accounts and Antigravity groups; one account needs no label.
  if (state.accounts && state.accounts.length > 1)
    return [`- ${name}${age}:${limited}`, ...state.accounts.map((account) => accountText(account, now, snapshot.id === "claude"))].join("\n");
  return `- ${name}: ${windowsText(state.windows, now) || "no quota windows"}${age}${limited}`;
}

/** Plain-text usage for the agent: remaining quota per window and the time until it resets. */
export function formatForAgent(providers: ReportedProviders, now = Date.now()): string {
  const snapshots = PROVIDER_IDS.flatMap((id) => (providers[id] ? [providers[id]] : []));
  const connected = snapshots.filter((snapshot) => snapshot.state.status !== "missing");
  if (connected.length === 0) return "No usage provider is connected in OpenCode.";
  const missing = snapshots.filter((snapshot) => snapshot.state.status === "missing").map((snapshot) => NAMES[snapshot.id]);
  return [
    "Subscription quota left per provider (percent remaining in each window and time until it resets):",
    ...connected.map((snapshot) => providerText(snapshot, now)),
    ...(missing.length ? [`Not connected: ${missing.join(", ")}.`] : []),
  ].join("\n");
}
