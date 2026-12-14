import { Rpc } from "@opencode/plugin/rpc";

/** The TUI fetches usage (it holds the credentials) and reports it; the server keeps it for the agent's tool. */
export const UsageRpc = Rpc.define({
  id: "usage",
  methods: {
    report: {
      input: {
        type: "object",
        properties: { providers: { type: "object" } },
        required: ["providers"],
      },
      output: { type: "object", properties: {} },
    },
  },
  events: {
    refresh: { schema: { type: "object", properties: {} } },
  },
});
