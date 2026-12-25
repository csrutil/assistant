import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const send = (data) => console.log(JSON.stringify(data));
const configOptions = [
  {
    id: "model",
    category: "model",
    type: "select",
    name: "Model",
    currentValue: "small",
    options: [{ value: "small", name: "Small" }],
  },
];
for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  const reply = (result) => send({ id: m.id, jsonrpc: "2.0", result });
  const rpc = (data) =>
    send({ id: m.id, type: "response", command: m.type, success: true, data });
  if (m.method === "initialize")
    reply({ protocolVersion: 1, agentCapabilities: {} });
  if (m.method === "session/new") reply({ sessionId: "one", configOptions });
  if (m.method === "session/set_mode") reply({});
  if (m.method === "session/set_config_option") reply({ configOptions });
  if (m.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "one",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "stream" },
        },
      },
    });
    if (m.params.prompt[0].text !== "wait") reply({ stopReason: "end_turn" });
  }
  if (m.method === "session/cancel" || m.type === "abort") {
    writeFileSync("cancelled", m.method || m.type);
    process.exit(0);
  }
  if (m.type === "get_available_models")
    rpc({
      models: [
        {
          provider: "sample",
          id: "org/small",
          name: "Small",
          extra: "private",
        },
      ],
    });
  if (m.type === "get_commands")
    rpc({
      commands: process.env.NO_USAGE
        ? []
        : [{ name: "usage", source: "extension" }],
    });
  if (m.type === "prompt" && m.message === "/usage") {
    send({
      type: "extension_ui_request",
      method: "notify",
      message: "Sample: 50% left",
    });
    rpc({ disposition: "handled" });
    continue;
  }
  if (m.type === "get_state")
    rpc({
      model: { provider: "sample", id: "org/small" },
      thinkingLevel: "high",
    });
  if (m.type === "set_model") rpc({});
  if (m.type === "prompt") {
    rpc({ disposition: "started" });
    send({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: "stream" },
    });
    if (m.message !== "wait")
      send({
        type: "agent_end",
        messages: [{ role: "assistant", stopReason: "stop" }],
      });
  }
}
