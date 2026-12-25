#!/usr/bin/env node
import { statSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { adapters } from "./adapters/index.js";
import { agents } from "./agent.js";
import { get, list, start, stop } from "./tasks.js";

const parsed = agents.safeParse(process.argv[2]);
if (!parsed.success || process.argv.length !== 3) {
  console.error("Usage: assistant <antigravity|droid|pi>");
  process.exit(1);
}
const agent = parsed.data;
const adapter = adapters[agent];
const server = new McpServer({ name: agent, version: "0.1.0" });
const cwd = z
  .string()
  .regex(/^\/[^\0]*$/)
  .optional()
  .describe(
    "Absolute trusted workspace. Defaults to the server working directory.",
  );
const taskId = z.uuid();
function result(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof data === "string" ? data : JSON.stringify(data),
      },
    ],
  };
}
function discover(
  name: string,
  description: string,
  fn: (dir: string, signal: AbortSignal) => unknown,
) {
  server.registerTool(
    name,
    { description, inputSchema: { cwd } },
    async ({ cwd }, { mcpReq }) =>
      result(
        await fn(
          cwd ?? process.cwd(),
          AbortSignal.any([mcpReq.signal, AbortSignal.timeout(45000)]),
        ),
      ),
  );
}
discover("list_models", "List selectable model IDs and names.", adapter.models);
discover(
  "list_skills",
  "List workspace and user skills, not built-in slash commands.",
  adapter.skills,
);
discover(
  "list_mcps",
  "List configured MCP server names and source files without starting them.",
  adapter.mcps,
);
discover(
  "list_tools",
  "List agent tools. If the result is Unavailable, return it without probing the CLI.",
  adapter.tools,
);
discover(
  "get_usage",
  "Get account quota and reset times. If the result is Unavailable, return it without probing the CLI.",
  adapter.usage,
);
server.registerTool(
  "start_task",
  {
    description: `Start an asynchronous ${agent} task in a trusted local workspace. No interactive permission approvals. Returns a taskId.`,
    inputSchema: {
      cwd,
      prompt: z.string().trim().min(1),
      model: z.string().min(1).optional().describe("Exact ID from list_models"),
      effort: z
        .string()
        .min(1)
        .optional()
        .describe("Agent reasoning level, e.g. high"),
    },
  },
  async ({ cwd = process.cwd(), ...args }) => {
    if (!statSync(cwd).isDirectory())
      throw Error("Expected a workspace directory");
    return result(await start(agent, { ...args, cwd }));
  },
);
server.registerTool(
  "list_tasks",
  { description: `List local ${agent} tasks, newest first.`, inputSchema: {} },
  () => result(list(agent)),
);
server.registerTool(
  "get_task",
  {
    description: "Read status, activity and accumulated text or final result.",
    inputSchema: { taskId },
  },
  ({ taskId }) => result(get(agent, taskId)),
);
server.registerTool(
  "stop_task",
  {
    description: "Request cancellation. Check get_task for final status.",
    inputSchema: { taskId },
  },
  ({ taskId }) => result(stop(agent, taskId)),
);
await server.connect(new StdioServerTransport());
