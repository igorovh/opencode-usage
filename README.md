# opencode-usage

A plugin for the [OpenCode](https://opencode.ai) TUI (v2) that shows how much of your **Codex**, **Claude**,
**GLM Coding Plan**, **OpenCode Go** and **Antigravity** quota is left: a card in the session sidebar, a one-liner in the prompt
footer and on the home screen, a `/usage` command, and a `usage_check` tool for the agent.

> Supports OpenCode V2 only, 2.2.5 or newer. V1 is not supported.

<p align="center">
  <img src="docs/demo.gif" alt="Usage line in the footer, the /usage toast and the usage card in the session sidebar" width="1000">
</p>

The demo shows, in order: the usage line in the footer, `/usage` with its summary toast, and the sidebar card
with two Claude accounts once a session is open. All numbers are made up.

## Features

- **Sidebar card** with a bar per quota window (`5h`, `7d`, `1m`), the percentage **remaining** and the time
  until it resets. Bars turn yellow at 50% and red at 20% remaining.
- **Prompt footer and home screen line** with the 5-hour window of every provider, e.g. `Codex 82% / Claude 64%`.
- **`/usage`** (slash command and palette) refreshes everything and shows a summary toast.
- **`usage_check` tool for the agent.** The agent can check how much quota is left in each window, per Claude
  account, and when it resets, for example before long work or to pick an account with quota left. Needs the
  plugin in `opencode.jsonc`, see [Install](#install).
- **Several Claude accounts.** With more than one Claude account connected in OpenCode, each gets its own rows
  and a masked email; a single account shows no email. With the Claude Agent integration connected, the plugin
  shows the Claude Code login instead.
- **Antigravity quota groups.** Gemini and Claude & GPT models each get their own `5h` and `7d` rows.
- **Only what you use.** Providers without credentials are hidden; you can switch off the rest in the options.
- **Gentle on the APIs.** Rate limits (`429`) start a cooldown that is shared by every open TUI window, and
  a transient error keeps the last good numbers on screen. Claude is fetched after each turn and otherwise
  every 2 → 4 → 8 → 15 minutes.

## Requirements

- OpenCode V2 2.2.5 or newer.
- An account with at least one of the providers:

| Provider | Where the plugin finds your login |
|---|---|
| Codex | `codex login` (`$CODEX_HOME/auth.json`, default `~/.codex`), or ChatGPT connected in OpenCode (`/connect`) |
| Claude | Claude accounts connected in OpenCode by an Anthropic auth plugin, or the Claude Code login when the Claude Agent integration is connected (`~/.claude/.credentials.json`, the macOS Keychain, `CLAUDE_CONFIG_DIR` respected). Needs a Pro or Max subscription. |
| GLM Coding Plan | Z.AI or Zhipu Coding Plan connected in OpenCode, or `ZAI_API_KEY` / `ZHIPU_API_KEY` |
| OpenCode Go | The `goApiKey` option, `OPENCODE_API_KEY`, or an OpenCode API key connected in OpenCode |
| Antigravity | The Antigravity CLI (`agy` 1.5.22 or newer) signed in with a Google account. Found through the `agyPath` option, `AGY_BIN`, `OPENCODE_AGY_PATH`, `PATH`, or the installer's default location |

## Install

Install the plugin from GitHub with the OpenCode CLI. Pin a release tag, so the install is cached and
`opencode plugin update` can tell when a new version is out:

```sh
opencode plugin add github:igorovh/opencode-usage#v0.5.2
```

This adds the plugin to the `plugins` array in `~/.config/opencode/cli.json`. Restart the TUI and the card
appears in the session sidebar.

### The `usage_check` tool

The agent's tool runs in the OpenCode server, so the plugin must also be in the `plugins` array of
`~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": ["github:igorovh/opencode-usage#v0.5.2"]
}
```

Use the same string as in `cli.json`. OpenCode loads the TUI part only once, and the TUI part keeps its options
from `cli.json`. The tool returns what the TUI last fetched and asks the TUI to refresh numbers older than a
minute; with no TUI open it returns the last numbers it got.

Update or remove it later:

```sh
opencode plugin update github:igorovh/opencode-usage
opencode plugin remove github:igorovh/opencode-usage
```

### Upgrading from `opencode2-usage`

The plugin used to be called `opencode2-usage` and was added to `opencode.jsonc`. Remove that entry and
install it again as shown above. Your cached usage data is kept.

## Options

Options go in **`~/.config/opencode/cli.json`**, in an object entry whose `package` is exactly the string you
installed. `opencode plugin add` does not write options for you, and options in `opencode.jsonc` never reach
the TUI.

```jsonc
{
  "plugins": [
    {
      "package": "github:igorovh/opencode-usage#v0.5.2",
      "options": {
        "providers": { "glm": false, "opencode-go": false },
        "footer": false
      }
    }
  ]
}
```

| Option | Default | Description |
|---|---|---|
| `providers` | all `true` | Turn providers off, e.g. `{ "codex": false }`. Ids: `codex`, `claude`, `glm`, `opencode-go`, `antigravity`. |
| `sidebar` | `true` | Show the sidebar card |
| `footer` | `true` | Show the prompt footer line |
| `home` | `true` | Show the home screen line |
| `refreshMs` | `60000` | How often Codex, GLM and Go are refreshed, in ms (minimum `15000`) |
| `goApiKey` | auto | OpenCode Go API key (`apiKey` works too) |
| `goBaseUrl` | `https://opencode.ai/zen/go` | OpenCode Go API base; must be `https` except for localhost |
| `claudeUserAgent` | `claude-code/2.1.0` | User agent sent to the Claude usage endpoint |
| `agyPath` | auto | Path to the `agy` binary |
| `log` | `false` | Write a JSONL log of every API call to `<data>/log/usage-plugin.log` (1 MB, then rotated) |

## How it works

The usage is fetched in the TUI. It reads credentials through OpenCode's credential API, never writes them, and
sends each token only to its own provider:

| Provider | Endpoint |
|---|---|
| Codex | `chatgpt.com/backend-api/wham/usage` |
| Claude | `api.anthropic.com/api/oauth/usage` |
| GLM | `api.z.ai` or `bigmodel.cn` `/api/monitor/usage/quota/limit` (picked from where the key was found) |
| OpenCode Go | `opencode.ai/zen/go/v1/usage` |

Antigravity is read by running `agy usage --json`, at most every 2 minutes unless you run `/usage`. The plugin
never reads agy's login and calls no Google endpoint itself. On Windows agy's background updater opens a
terminal window for a moment, so the plugin marks agy's update check as done before each run and runs a hidden
`agy update` itself once a day instead.

None of these endpoints are documented, so they can change without notice. The Claude endpoint throttles
unknown clients, which is why the default user agent looks like Claude Code.

The last numbers and any rate-limit cooldown are kept in the plugin's storage, so they survive restarts and are
shared between TUI windows. After each refresh the TUI sends the numbers to the plugin's server part over
OpenCode's plugin RPC, and `usage_check` reads them from there. The server part never sees a credential.

The package ships a precompiled `dist/`: OpenCode does not apply the Solid transform to plugins installed
under `node_modules` ([anomalyco/opencode#39986](https://github.com/anomalyco/opencode/issues/39986)).

## Development

Requires [Bun](https://bun.sh).

```sh
git clone https://github.com/igorovh/opencode-usage.git
cd opencode-usage
bun install
bun run typecheck
bun test
bun run check:usage   # print your usage from the command line, without the TUI
```

To run your checkout instead of the published plugin, put its path in `cli.json` and restart the TUI. A local
folder loads `tui.ts` straight from `src/`, and OpenCode reloads it when a file changes.

```jsonc
{
  "plugins": ["/path/to/opencode-usage"]
}
```

Run `bun run compile` before you commit a change to `src/`; CI fails when `dist/` is out of date.

The README demo is recorded with [VHS](https://github.com/charmbracelet/vhs): `vhs docs/demo.tape`. It runs
OpenCode in a throwaway profile, and `OPENCODE_USAGE_FIXTURE` points the plugin at `docs/demo-fixture.json`
instead of the real APIs. `bun run record` records the same made-up usage with
[opencode-tui-recorder](https://github.com/igorovh/opencode-tui-recorder); see "Demo recordings" in `AGENTS.md`.

## Credits

- [slkiser/opencode-quota](https://github.com/slkiser/opencode-quota) for the Codex usage parsing.
- [steipete/codexbar](https://github.com/steipete/codexbar) for the Claude user agent trick.

## License

[MIT](LICENSE)
