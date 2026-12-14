/** Import specifiers the host provides to plugins (anything else gets its own copy or is missing). */
export const HOST_MODULES: readonly string[] = [
  "@opencode/plugin",
  "@opencode/plugin/tui",
  "@opencode/plugin/rpc",
  "effect",
  "@opentui/core",
  "@opentui/solid",
  "@opentui/solid/components",
  "@opentui/solid/jsx-runtime",
  "solid-js",
  "solid-js/store",
];
