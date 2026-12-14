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
const REFRESH_POLL_MS = 250;

export default Plugin.define({
  id: "usage",
  async setup(ctx) {
    // Each directory gets its own plugin instance and the TUI reports to the server's own directory,
    // but plugin storage is shared by all of them, so the report lives there.
    const read = () => ctx.storage.get("report").catch(() => undefined) as Promise<Report | undefined>;

    const rpc = await ctx.rpc.register(UsageRpc, {
      report: async (input) => {
        const report = { providers: (input as { providers: ReportedProviders }).providers, receivedAt: Date.now() };
        await ctx.storage.set("report", JSON.parse(JSON.stringify(report)));
        return {};
      },
    });

    /** Asks every open TUI to refresh, then waits for a report newer than the request. */
    const refreshed = async (): Promise<Report | undefined> => {
      const asked = Date.now();
      await rpc.events.emit("refresh", {});
      while (Date.now() - asked < REFRESH_WAIT_MS) {
        await Bun.sleep(REFRESH_POLL_MS);
        const report = await read();
        if (report && report.receivedAt >= asked) return report;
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
          "left, or when the user asks about usage or limits.",
        ].join(" "),
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "usage" },
        execute: async () => {
          const stored = await read();
          const report = stored && Date.now() - stored.receivedAt <= FRESH_MS ? stored : await refreshed();
          return { content: report ? formatForAgent(report.providers) : NO_DATA };
        },
      });
    });
  },
});
