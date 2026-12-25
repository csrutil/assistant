import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { connect, poll } from "./helpers.js";

for (const [name, bin] of [
  ["pi", "pi"],
  ["droid", "droid"],
  ["antigravity", "agy"],
]) {
  test(`${name}: isolated tools, protocol, reconnect and cancellation`, async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "assistant-mock-"));
    const env = { HOME: cwd, PATH: cwd };
    writeFileSync(
      join(cwd, bin),
      `#!${process.execPath}\n${readFileSync(new URL("./agent-fixture.js", import.meta.url), "utf8")}`,
      { mode: 0o700 },
    );
    let s = await connect(name, env);
    t.after(() => s.close());
    const tools = await s.tools();
    assert.deepEqual(
      tools.sort(),
      [
        "list_models",
        "list_mcps",
        "list_skills",
        "start_task",
        "list_tasks",
        "get_task",
        "stop_task",
        "get_usage",
        "list_tools",
      ].sort(),
    );
    if (name === "pi")
      assert.equal(await s.call("get_usage", { cwd }), "Sample: 50% left");
    if (name === "droid")
      assert.equal(await s.call("get_usage", { cwd }), "Unavailable");
    if (name === "antigravity")
      assert.equal(await s.call("list_tools", { cwd }), "Unavailable");
    const model = name === "pi" ? "sample/org/small" : "small";
    assert.deepEqual(await s.call("list_models", { cwd }), [
      { id: model, name: "Small" },
    ]);
    await assert.rejects(s.call("get_task", { taskId: "../file" }));
    const id = await s.call("start_task", { cwd, model, prompt: "wait" });
    await s.close();
    s = await connect(name, env);
    await poll(s, id, (t) => t.output === "stream");
    assert.equal((await s.call("list_tasks"))[0].taskId, id.taskId);
    await s.call("stop_task", id);
    await poll(s, id, (t) => t.status === "stopped");
    assert.equal(
      readFileSync(join(cwd, "cancelled"), "utf8"),
      name === "pi" ? "abort" : "session/cancel",
    );
    const next = await s.call("start_task", { cwd, model, prompt: "finish" });
    const done = await poll(s, next, (t) => t.status === "completed");
    assert.equal(done.output, "stream");
    assert.equal((await s.call("stop_task", next)).status, "completed");
    const bad = await s.call("start_task", {
      cwd,
      model: "bad",
      prompt: "finish",
    });
    await poll(s, bad, (t) => t.status === "failed");
  });
}
test("MCP discovery returns names only, and accepts empty files", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "assistant-config-"));
  const s = await connect("droid", { HOME: cwd });
  t.after(() => s.close());
  mkdirSync(join(cwd, ".factory"));
  const path = join(cwd, ".factory/mcp.json");
  writeFileSync(path, "");
  assert.deepEqual(await s.call("list_mcps", { cwd }), []);
  writeFileSync(
    path,
    JSON.stringify({
      mcpServers: { example: { env: { token: "placeholder" } } },
    }),
  );
  assert.deepEqual(await s.call("list_mcps", { cwd }), [
    { name: "example", path },
  ]);
});

test("Pi reports missing /usage without sending a model prompt", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "assistant-pi-"));
  writeFileSync(
    join(cwd, "pi"),
    `#!${process.execPath}\n${readFileSync(new URL("./agent-fixture.js", import.meta.url), "utf8")}`,
    { mode: 0o700 },
  );
  const s = await connect("pi", { HOME: cwd, PATH: cwd, NO_USAGE: "1" });
  t.after(() => s.close());
  assert.equal(await s.call("get_usage", { cwd }), "Unavailable");
});

test("Droid quota parses only the selected plan and window rows", async () => {
  const { quotaPage } = await import("../dist/adapters/droid.js");
  assert.deepEqual(
    quotaPage(
      "│ Rate limits\n│ ○ Standard | ◉ Droid Core | ○ Extra Usage\n│ 5-hour  100% left   Use Droid to start  │\n│ Weekly  80% left    ↻ 1 day   │\n│ unrelated line",
    ),
    {
      plan: "Droid Core",
      windows: ["5-hour 100% left", "Weekly 80% left (resets in 1 day)"],
    },
  );
  assert.equal(
    quotaPage(
      "│ Rate limits\n│ ◉ Standard | ○ Droid Core | ○ Extra Usage\nLoading",
    ),
    undefined,
  );
});
