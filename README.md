# Assistant

Use Droid, Antigravity, or Pi from any MCP client. Each server runs one local
agent and exposes the same nine tools. Start a code review, disconnect, then
come back for the result without keeping an MCP request open.

## Run from GitHub

Use Node.js 24, npm and Git on macOS or Linux. Install the agent CLI you
want to use (`droid`, `agy` or `pi`), put it on `PATH` and sign in through
that CLI. You don't need a local checkout of Assistant.

```sh
npx -y github:csrutil/assistant droid
npx -y github:csrutil/assistant antigravity
npx -y github:csrutil/assistant pi
```

Each command starts one MCP server. It waits for MCP requests on standard
input, so you won't see a chat prompt. On the first run, npm downloads the
repository and builds it. To pin a revision, append `#<commit>` to
`github:csrutil/assistant`.

### Connect Pi

Merge the entries you want into `~/.pi/agent/mcp.json`.

```json
{
  "mcpServers": {
    "droid": {
      "command": "npx",
      "args": ["-y", "github:csrutil/assistant", "droid"]
    },
    "antigravity": {
      "command": "npx",
      "args": ["-y", "github:csrutil/assistant", "antigravity"]
    },
    "pi": {
      "command": "npx",
      "args": ["-y", "github:csrutil/assistant", "pi"]
    }
  }
}
```

Run `pi mcp list`. Each configured server should report nine tools. Restart
an existing Pi session to load the new configuration.

## Tools

The server name selects the agent. You do not pass an `agent` argument.
Discovery tools and `start_task` accept an optional absolute `cwd`. If you
omit it, the server uses its working directory.

| Tool | What you get |
| --- | --- |
| `list_models` | Model IDs and names. Pass an exact ID to `start_task`. |
| `list_skills` | Installed skill manifests for ACP agents or registered Pi skills. |
| `list_mcps` | Configured MCP server names and source paths, without starting them. |
| `list_tools` | The agent's tool inventory or worker allowlist. |
| `get_usage` | Account limits, remaining quota, or provider balance. |
| `start_task` | A `taskId` for a new task. Requires `prompt`. Optional: `cwd`, `model`, `effort`. |
| `list_tasks` | Task summaries for this agent across local workspaces, newest first. |
| `get_task` | Status, activity, accumulated text, and any error for a `taskId`. |
| `stop_task` | A cancellation request for a `taskId` and the latest task state. |

**`Unavailable` is different from `[]`.** If the agent cannot report its tool
inventory or quota, Assistant returns the literal text `Unavailable`. An empty
list means discovery succeeded and found no entries.

| Agent | Task protocol | `list_tools` | `get_usage` |
| --- | --- | --- | --- |
| Droid | `droid acp` | CLI inventory and permission status | Standard and Core limits from `/limits`. Requires `tmux`. |
| Antigravity | `agy acp` | `Unavailable` with the tested CLI | `agy usage --json` |
| Pi | `pi --mode rpc` | Worker allowlist | Active provider through a Pi extension that registers `/usage`. |

Droid opens `/limits` in a temporary, isolated tmux server. Changes to the
Droid terminal layout can affect quota detection.

## Example: review a change

Call `start_task` on the Droid server with these arguments:

```json
{
  "cwd": "/home/me/project",
  "prompt": "Review the retry logic in src/client.ts. Report bugs with line numbers. Do not edit files."
}
```

Pass the returned `taskId` to `get_task` on the same server. To cancel, call
`stop_task` with that ID. A task can be `running` or `stopping` before it
reaches `completed`, `failed`, or `stopped`.

Each task starts a fresh agent in a detached worker. Tasks have no runtime
deadline. Discovery requests time out after 45 seconds. If you disconnect,
reconnect as the same OS user on the same host and use `list_tasks` to find
previous work.

## Permissions and storage

Use trusted workspaces. **Assistant is not a sandbox.** Droid runs in `normal`
mode and Antigravity in `default` mode. Assistant declines interactive ACP
permission requests. Agents can still perform actions their own policy allows.

Pi workers use `--no-session --no-mcp --tools read,ffgrep,fffind`. Install the
Pi extensions that provide `ffgrep` and `fffind` for those tools to work.
Disabling MCP in workers prevents Pi from starting nested Assistant servers.

Workers save task output and workspace paths under `~/.assistant/tasks/<agent>/`.
These files may contain private code. They remain until you remove them.

## Development

```sh
git clone https://github.com/csrutil/assistant.git
cd assistant
npm ci
npm test          # Build and run offline tests with local fixtures
biome check .     # Check formatting and lint with the Biome CLI
node test/live.js # Optional: use all three installed agents
```

The live test asks each agent to read a temporary file, reconnects, and checks
its answer. It uses your signed-in accounts and may incur charges.
