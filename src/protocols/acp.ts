import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import { type Adapter, launch, type Progress } from "../agent.js";

export function acpAdapter(
  command: string,
  args: string[],
  modeId: string,
  skillRoots: (cwd: string) => string[],
): Pick<Adapter, "models" | "skills" | "run"> {
  async function session<T>(
    cwd: string,
    signal: AbortSignal,
    progress: Progress,
    fn: (
      agent: acp.ClientContext,
      session: acp.NewSessionResponse,
    ) => Promise<T>,
  ) {
    const { child, terminate } = launch(command, args, cwd, signal);
    const app = acp
      .client({ name: "assistant" })
      .onRequest("session/request_permission", () => ({
        outcome: { outcome: "cancelled" },
      }))
      .onNotification("session/update", ({ params: { update } }) => {
        if (
          update.sessionUpdate === "agent_message_chunk" &&
          update.content.type === "text"
        )
          progress({ text: update.content.text });
        if (update.sessionUpdate === "tool_call")
          progress({ activity: update.title });
      });
    const stream = acp.ndJsonStream(
      Writable.toWeb(child.stdin),
      Readable.toWeb(child.stdout),
    );
    const connection = app.connect(stream);
    child.once("error", (err) => connection.close(err));
    const agent = connection.agent;
    try {
      await agent.request("initialize", {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {},
      });
      const state = await agent.request("session/new", { cwd, mcpServers: [] });
      signal.throwIfAborted();
      return await fn(agent, state);
    } finally {
      connection.close();
      terminate();
    }
  }
  return {
    models: (cwd, signal) =>
      session(
        cwd,
        signal,
        () => {},
        async (_, state) => {
          const model = state.configOptions?.find(
            (c) => c.category === "model",
          );
          if (model?.type !== "select")
            throw Error("No model options returned by ACP");
          return model.options
            .flatMap((option) =>
              "options" in option ? option.options : [option],
            )
            .map(({ value, name }) => ({ id: value, name }));
        },
      ),
    async skills(cwd) {
      // ACP mixes slash commands and skills. Only report installed skill manifests.
      const roots = [
        join(cwd, ".agents"),
        join(cwd, ".agent"),
        join(homedir(), ".agents"),
        ...skillRoots(cwd),
      ];
      return [...new Set(roots)].flatMap((root) => {
        const dir = join(root, "skills");
        if (!existsSync(dir)) return [];
        return readdirSync(dir)
          .filter((name) => existsSync(join(dir, name, "SKILL.md")))
          .map((name) => ({ name, path: join(dir, name, "SKILL.md") }));
      });
    },
    run: (task, signal, progress) =>
      session(task.cwd, signal, progress, async (agent, state) => {
        const { sessionId } = state;
        await agent.request("session/set_mode", {
          sessionId,
          modeId,
        });
        let options = state.configOptions;
        for (const [category, value] of [
          ["model", task.model],
          ["thought_level", task.effort],
        ] as const) {
          if (!value) continue;
          const opt = options?.find((c) => c.category === category);
          if (
            opt?.type !== "select" ||
            !opt.options.some((o) =>
              "options" in o
                ? o.options.some((v) => v.value === value)
                : o.value === value,
            )
          )
            throw Error(`Unsupported ${category}: ${value}`);
          const result = await agent.request("session/set_config_option", {
            sessionId,
            configId: opt.id,
            value,
          });
          options = result.configOptions;
          if (options.find((c) => c.id === opt.id)?.currentValue !== value)
            throw Error(`Agent did not select ${category}: ${value}`);
        }
        const model = options?.find(
          (c) => c.category === "model",
        )?.currentValue;
        if (typeof model === "string") progress({ model });
        signal.throwIfAborted();
        const cancel = () =>
          void agent.notify("session/cancel", { sessionId }).catch(() => {});
        signal.addEventListener("abort", cancel, { once: true });
        try {
          const reply = await agent.request("session/prompt", {
            sessionId,
            prompt: [{ type: "text", text: task.prompt }],
          });
          if (reply.stopReason !== "end_turn")
            throw Error(`Agent stopped: ${reply.stopReason}`);
        } finally {
          signal.removeEventListener("abort", cancel);
        }
      }),
  };
}
