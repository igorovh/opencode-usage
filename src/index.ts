/**
 * opencode-usage - server part: the `usage_check` tool for the agent.
 * The TUI holds the credentials and fetches usage; it reports every refresh here over RPC.
 */

import { Plugin } from "@opencode/plugin";
import { NO_DATA, formatForAgent, type ReportedProviders } from "./agent";
import { UsageRpc } from "./rpc";

interface Report {
  providers: ReportedProviders;
  receivedAt: number;
}

/** Older reports ask the TUI for a refresh first; it refreshes every minute on its own. */
const FRESH_MS = 60_000;
/** How long the tool waits for the TUI to answer a refresh; with no TUI open it returns what it has. */
const REFRESH_WAIT_MS = 8_000;

export default Plugin.define({
  id: "usage",
  async setup(ctx) {
    let report = (await ctx.storage.get("report").catch(() => undefined)) as Report | undefined;
    const waiting = new Set<() => void>();

    const rpc = await ctx.rpc.register(UsageRpc, {
      report: async (input) => {
        report = { providers: (input as { providers: ReportedProviders }).providers, receivedAt: Date.now() };
        for (const resolve of waiting) resolve();
        waiting.clear();
        await ctx.storage.set("report", JSON.parse(JSON.stringify(report))).catch(() => {});
        return {};
      },
    });

    const nextReport = () =>
      new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          waiting.delete(done);
          resolve();
        }, REFRESH_WAIT_MS);
        waiting.add(done);
      });

    await ctx.tool.transform((editor) => {
      editor.namespace({ name: "usage", description: "Subscription usage limits of the user's AI providers" });
      editor.add({
        name: "check",
        description: [
          "Check how much of the user's subscription quota is left for Codex, Claude, GLM Coding Plan, OpenCode Go",
          "and Antigravity: the percent remaining in each window (5-hour, weekly, monthly), when it resets, and each",
          "Claude account separately. Use it before long or expensive work, to choose a provider or account with quota",
          "left, or when the user asks about usage or limits.",
        ].join(" "),
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "usage" },
        execute: async () => {
          if (!report || Date.now() - report.receivedAt > FRESH_MS) {
            const next = nextReport();
            await rpc.events.emit("refresh", {});
            await next;
          }
          return { content: report ? formatForAgent(report.providers) : NO_DATA };
        },
      });
    });
  },
});
