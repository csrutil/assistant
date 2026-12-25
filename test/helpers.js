import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

export async function connect(agent, env = {}) {
  const client = new Client({ name: "assistant-test", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        fileURLToPath(new URL("../dist/index.js", import.meta.url)),
        agent,
      ],
      env,
    }),
  );
  return {
    close: () => client.close(),
    tools: async () => (await client.listTools()).tools.map((t) => t.name),
    async call(name, args = {}) {
      const r = await client.callTool({ name, arguments: args });
      const text = r.content[0].text;
      if (r.isError) throw Error(text);
      return name === "get_usage" || text === "Unavailable"
        ? text
        : JSON.parse(text);
    },
  };
}
export async function poll(server, id, until, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const task = await server.call("get_task", id);
    if (until(task)) return task;
    await wait(100);
  } while (Date.now() < end);
  throw Error(`Wait expired: ${id.taskId}`);
}
