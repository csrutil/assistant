import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Adapter, Agent, Task } from "./agent.js";

interface Snapshot {
  taskId: string;
  status: "running" | "stopping" | "completed" | "failed" | "stopped";
  pid: number;
  cwd: string;
  model?: string;
  startedAt: string;
  endedAt?: string;
  activity?: string;
  output: string;
  error?: string;
}
function directory(agent: Agent) {
  return join(homedir(), ".assistant", "tasks", agent);
}
function file(agent: Agent, id: string) {
  return join(directory(agent), `${id}.json`);
}

// A worker owns the snapshot. Clients only ever create a cancellation marker.
export function get(agent: Agent, taskId: string) {
  const path = file(agent, taskId);
  if (!existsSync(path)) throw Error("Unknown task");
  const task: Snapshot = JSON.parse(readFileSync(path, "utf8"));
  if (task.status === "running") {
    try {
      process.kill(task.pid, 0);
    } catch {
      const latest: Snapshot = JSON.parse(readFileSync(path, "utf8"));
      if (latest.status !== "running") return latest;
      return {
        ...task,
        status: "failed" as const,
        error: "Worker exited unexpectedly",
      };
    }
    if (existsSync(`${path}.stop`)) task.status = "stopping";
  }
  return task;
}
export function list(agent: Agent) {
  if (!existsSync(directory(agent))) return [];
  return readdirSync(directory(agent))
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const { output, pid, ...summary } = get(agent, f.slice(0, -5));
      return summary;
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
export function stop(agent: Agent, id: string) {
  if (get(agent, id).status === "running")
    writeFileSync(`${file(agent, id)}.stop`, "", { mode: 0o600 });
  return get(agent, id);
}
export function start(agent: Agent, task: Task) {
  mkdirSync(directory(agent), { recursive: true, mode: 0o700 });
  const taskId = randomUUID();
  const worker = fork(
    new URL("./worker.js", import.meta.url),
    [agent, taskId],
    { detached: true, stdio: "ignore", execArgv: [] },
  );
  return new Promise<{ taskId: string }>((resolve, reject) => {
    worker.once("error", reject);
    worker.once("exit", () => reject(Error("Worker failed to start")));
    worker.once("message", () => {
      worker.disconnect();
      worker.unref();
      resolve({ taskId });
    });
    worker.send(task);
  });
}
export async function execute(
  agent: Agent,
  adapter: Adapter,
  taskId: string,
  task: Task,
) {
  const path = file(agent, taskId);
  const state: Snapshot = {
    taskId,
    status: "running",
    pid: process.pid,
    cwd: task.cwd,
    model: task.model,
    startedAt: new Date().toISOString(),
    output: "",
  };
  function save() {
    writeFileSync(`${path}.tmp`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }
  save();
  process.send?.("ready");
  const controller = new AbortController();
  let changed = false;
  const timer = setInterval(() => {
    if (existsSync(`${path}.stop`)) controller.abort();
    if (changed) {
      save();
      changed = false;
    }
  }, 250);
  try {
    await adapter.run(task, controller.signal, (update) => {
      if (update.model) state.model = update.model;
      if (update.activity) state.activity = update.activity;
      if (update.text) state.output += update.text;
      changed = true;
    });
    if (!state.output.trim()) throw Error("No text returned");
    state.status = "completed";
  } catch (error) {
    state.status = "failed";
    state.error = error instanceof Error ? error.message : "Agent failed";
  } finally {
    clearInterval(timer);
    if (controller.signal.aborted) {
      state.status = "stopped";
      delete state.error;
    }
    state.endedAt = new Date().toISOString();
    save();
  }
}
