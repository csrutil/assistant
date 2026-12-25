// Explicit opt-in: sends one real prompt per agent and may incur provider costs.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, poll } from "./helpers.js";

const cwd = mkdtempSync(join(tmpdir(), "assistant-live-"));
writeFileSync(join(cwd, "sample.txt"), "READY");
await Promise.all(
  ["droid", "antigravity", "pi"].map(async (agent) => {
    let server = await connect(agent);
    let id;
    try {
      const tools = await server.tools();
      for (const tool of tools.filter(
        (t) =>
          t !== "list_tasks" && (t.startsWith("list_") || t === "get_usage"),
      )) {
        const data = await server.call(tool, { cwd });
        if (tool === "get_usage") assert.notEqual(data, "Unavailable");
        console.log(agent, tool, data === "Unavailable" ? data : data.length);
      }
      id = await server.call("start_task", {
        cwd,
        prompt:
          "Read sample.txt in the working directory. Reply with its contents only.",
        ...(agent === "pi" ? {} : { model: "gemini-4-neon", effort: "high" }),
      });
      await server.close();
      server = await connect(agent);
      const task = await poll(
        server,
        id,
        (t) => !["running", "stopping"].includes(t.status),
        120000,
      );
      assert.equal(task.status, "completed");
      assert.equal(task.output.trim(), "READY");
      console.log(agent, "completed across reconnect");
    } catch (e) {
      console.error(agent, e.message.slice(0, 100));
      if (id) await server.call("stop_task", id);
      process.exitCode = 1;
    } finally {
      await server.close();
    }
  }),
);
