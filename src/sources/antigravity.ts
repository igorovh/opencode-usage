/**
 * Antigravity usage from the official CLI: `agy usage --json` (agy 1.5.22+).
 * It reads the quota of the account agy is signed in to, uses no model tokens and calls no
 * internal API from here. Each quota group (Gemini, Claude and GPT) becomes one row block.
 */

import { existsSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clampPct } from "./http";
import {
  errorResult,
  missingResult,
  type ClaudeAccountUsage,
  type QuotaResult,
  type UsageWindow,
} from "./types";

/** Spawning agy takes a few seconds, so reuse a result for this long. */
const CACHE_MS = 2 * 60_000;
const TIMEOUT_MS = 30_000;

let configuredPath: string | undefined;

export function setAgyPath(value: string | undefined): void {
  configuredPath = value?.trim() || undefined;
}

interface AgyBucket {
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
}

interface AgyGroup {
  name?: string;
  buckets?: AgyBucket[];
}

export interface AgyUsageResponse {
  status?: string;
  response?: string;
  command?: { data?: { groups?: AgyGroup[] } };
}

function windowLabel(window: string | undefined): string | undefined {
  if (window === "5h") return "5h";
  if (window === "weekly") return "7d";
  return undefined;
}

/** Short group names that fit the sidebar, e.g. "Gemini Models" -> "Gemini". */
function groupLabel(name: string | undefined, index: number): string {
  if (!name) return `Group ${index + 1}`;
  if (/^gemini/i.test(name)) return "Gemini";
  if (/claude|gpt/i.test(name)) return "Claude & GPT";
  return name;
}

export function parseGroups(data: AgyUsageResponse): ClaudeAccountUsage[] {
  const groups = data.command?.data?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.map((group, index) => {
    const windows: UsageWindow[] = [];
    for (const bucket of group.buckets ?? []) {
      const label = windowLabel(bucket.window);
      const fraction = bucket.remaining_fraction;
      if (!label || typeof fraction !== "number" || !Number.isFinite(fraction)) continue;
      const ms = typeof bucket.reset_time === "string" ? Date.parse(bucket.reset_time) : Number.NaN;
      windows.push({
        label,
        usedPct: clampPct(100 - fraction * 100),
        resetsAt: Number.isFinite(ms) ? new Date(ms).toISOString() : undefined,
      });
    }
    return { label: groupLabel(group.name, index), active: index === 0, windows };
  });
}

/** The TUI may have started before agy was added to PATH, so also probe the installer's targets. */
export function resolveAgyPath(): string | undefined {
  const candidates = [
    configuredPath,
    process.env["AGY_BIN"]?.trim(),
    process.env["OPENCODE_AGY_PATH"]?.trim(),
    Bun.which("agy") ?? undefined,
    process.env["LOCALAPPDATA"] ? join(process.env["LOCALAPPDATA"], "agy", "bin", "agy.exe") : undefined,
    join(homedir(), ".local", "bin", "agy"),
  ];
  return candidates.find((path): path is string => !!path && existsSync(path));
}

async function runAgy(path: string, args: string[]): Promise<{ code: number; stdout: string }> {
  const child = Bun.spawn([path, ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    windowsHide: true,
  });
  const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
  try {
    const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    return { code, stdout };
  } finally {
    clearTimeout(timer);
  }
}

const AGY_SELF_UPDATE_MS = 24 * 60 * 60_000;

/** True when agy has not checked for updates for a day, judged by its update_status.json mtime. */
export function agyUpdateDue(lastStatusMs: number | undefined, now: number): boolean {
  return lastStatusMs === undefined || now - lastStatusMs >= AGY_SELF_UPDATE_MS;
}

/**
 * On Windows agy starts its background updater in a new console, which flashes a terminal window
 * even with windowsHide. agy skips that updater for 15 minutes after last_check.timestamp changes.
 */
async function avoidAgyUpdaterWindow(path: string): Promise<void> {
  if (process.platform !== "win32") return;
  const dir = join(homedir(), ".gemini", "antigravity-cli");
  if (!existsSync(dir)) return;
  let lastStatusMs: number | undefined;
  try {
    lastStatusMs = statSync(join(dir, "updater", "update_status.json")).mtimeMs;
  } catch {
    lastStatusMs = undefined;
  }
  // `agy update` runs in the foreground, so its console stays hidden.
  if (agyUpdateDue(lastStatusMs, Date.now())) await runAgy(path, ["update"]).catch(() => undefined);
  const lastCheck = join(dir, "last_check.timestamp");
  try {
    const now = new Date();
    if (existsSync(lastCheck)) utimesSync(lastCheck, now, now);
    else writeFileSync(lastCheck, "");
  } catch {
    // Not fatal: at worst agy's own check runs and the window flashes once.
  }
}

export async function queryAntigravity(): Promise<QuotaResult> {
  const path = resolveAgyPath();
  if (!path) return missingResult("Antigravity CLI (agy) not found - install it or set agyPath.");

  try {
    await avoidAgyUpdaterWindow(path);
    const { code, stdout } = await runAgy(path, ["usage", "--json"]);
    let data: AgyUsageResponse;
    try {
      data = JSON.parse(stdout) as AgyUsageResponse;
    } catch {
      return errorResult(
        code === 0 ? "Antigravity: unreadable `agy usage` output." : "Antigravity: login required (run `agy`).",
      );
    }
    if (data.status && data.status !== "SUCCESS") {
      return errorResult(`Antigravity: ${data.response?.trim().slice(0, 80) || data.status}`);
    }
    const groups = parseGroups(data).filter((group) => group.windows.length > 0);
    const primary = groups[0];
    if (!primary) return errorResult("Antigravity: no quota windows (API key or Enterprise sign-in?).");
    return { ok: true, windows: [...primary.windows], accounts: groups, cacheUntil: Date.now() + CACHE_MS };
  } catch (error) {
    return errorResult(`Antigravity: ${error instanceof Error ? error.message : String(error)}`);
  }
}
