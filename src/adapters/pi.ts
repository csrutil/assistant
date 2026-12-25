import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { type Adapter, launch, type Progress } from "../agent.js";
import { mcps, UNAVAILABLE } from "../discovery.js";

const piTools = ["read", "ffgrep", "fffind"];
const models = z.object({
  models: z.array(
    z.object({ provider: z.string(), id: z.string(), name: z.string() }),
  ),
});
const commands = z.object({
  commands: z.array(
    z.object({
      name: z.string(),
      source: z.string(),
      description: z.string().optional(),
    }),
  ),
});

async function rpc(
  cwd: string,
  signal: AbortSignal,
  request: string,
  params: Record<string, string> = {},
  progress?: Progress,
) {
  const { child, terminate } = launch(
    "pi",
    ["--mode", "rpc", "--no-session", "--no-mcp", "--tools", piTools.join(",")],
    cwd,
    signal,
  );
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let failure: Error | undefined;
  child.once("error", (err) => {
    failure = err;
    lines.close();
  });
  let id = 0;
  function send(type: string, args = {}) {
    child.stdin.write(
      `${JSON.stringify({ id: String(++id), type, ...args })}\n`,
    );
  }
  const cancel = () => send("abort");
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (params.model) {
      const [provider, ...parts] = params.model.split("/");
      if (!provider || !parts.join("/"))
        throw Error("Pi model must be provider/model");
      send("set_model", { provider, modelId: parts.join("/") });
    }
    let promptSent = false;
    let usageMessage: string | undefined;
    const usage = request === "usage";
    function start() {
      if (params.effort) send("set_thinking_level", { level: params.effort });
      else send("get_state");
    }
    if (!params.model) {
      if (request === "prompt") start();
      else send(usage ? "get_commands" : request);
    }
    for await (const line of lines) {
      signal.throwIfAborted();
      const msg = JSON.parse(line);
      if (
        usage &&
        promptSent &&
        msg.type === "extension_ui_request" &&
        msg.method === "notify" &&
        typeof msg.message === "string"
      )
        usageMessage = msg.message;
      if (msg.type === "response") {
        if (usage) {
          if (!msg.success) return UNAVAILABLE;
          if (msg.command === "get_commands") {
            // Never submit /usage to a model if the extension is absent.
            if (
              !commands
                .parse(msg.data)
                .commands.some(
                  (c) => c.name === "usage" && c.source === "extension",
                )
            )
              return UNAVAILABLE;
            promptSent = true;
            send("prompt", { message: "/usage" });
            continue;
          }
          if (msg.command === "prompt") {
            if (msg.data?.disposition !== "handled" || !usageMessage)
              return UNAVAILABLE;
            return usageMessage.startsWith("Quota unavailable")
              ? UNAVAILABLE
              : usageMessage;
          }
          continue;
        }
        if (!msg.success) throw Error(`Pi rejected ${msg.command}`);
        if (request !== "prompt") return msg.data as unknown;
        if (msg.command === "set_model") start();
        if (msg.command === "set_thinking_level") send("get_state");
        if (msg.command === "get_state") {
          const { model, thinkingLevel } = msg.data;
          if (!model) throw Error("No Pi model available");
          const selected = `${model.provider}/${model.id}`;
          if (params.model && params.model !== selected)
            throw Error("Pi did not select the requested model");
          if (params.effort && params.effort !== thinkingLevel)
            throw Error("Unsupported Pi effort");
          progress?.({ model: selected });
          send("prompt", { message: params.prompt });
          promptSent = true;
        }
        if (msg.command === "prompt" && msg.data?.disposition !== "started")
          throw Error("Pi handled the input as a command");
      } else if (
        msg.type === "message_update" &&
        msg.assistantMessageEvent?.type === "text_delta"
      )
        progress?.({ text: msg.assistantMessageEvent.delta });
      else if (msg.type === "tool_execution_start")
        progress?.({ activity: msg.toolName });
      else if (msg.type === "agent_end" && promptSent) {
        const last = msg.messages?.findLast(
          (m: { role: string }) => m.role === "assistant",
        );
        if (
          !last ||
          last.stopReason === "error" ||
          last.stopReason === "aborted"
        )
          throw Error("Pi did not complete the task");
        return;
      } else if (
        msg.type === "extension_ui_request" &&
        ["confirm", "select", "input", "editor"].includes(msg.method)
      ) {
        child.stdin.write(
          `${JSON.stringify({
            type: "extension_ui_response",
            id: msg.id,
            cancelled: true,
          })}\n`,
        );
      }
    }
    throw failure ?? Error("Pi exited before responding");
  } finally {
    signal.removeEventListener("abort", cancel);
    lines.close();
    terminate();
  }
}
export const pi: Adapter = {
  tools: () => piTools,
  async usage(cwd, signal) {
    try {
      return await rpc(cwd, signal, "usage");
    } catch {
      return UNAVAILABLE;
    }
  },
  mcps: (cwd) =>
    mcps([
      join(
        process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"),
        "mcp.json",
      ),
      join(cwd, ".pi/mcp.json"),
    ]),
  async models(cwd, signal) {
    return models
      .parse(await rpc(cwd, signal, "get_available_models"))
      .models.map((m) => ({ id: `${m.provider}/${m.id}`, name: m.name }));
  },
  async skills(cwd, signal) {
    return commands
      .parse(await rpc(cwd, signal, "get_commands"))
      .commands.filter((c) => c.source === "skill")
      .map((c) => ({
        name: c.name.replace(/^skill:/, ""),
        description: c.description,
      }));
  },
  async run(task, signal, progress) {
    await rpc(task.cwd, signal, "prompt", task, progress);
  },
};
