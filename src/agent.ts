import { spawn } from "node:child_process";
import { z } from "zod";

export const agents = z.enum(["antigravity", "droid", "pi"]);
export type Agent = z.infer<typeof agents>;
export type Task = {
  cwd: string;
  prompt: string;
  model?: string;
  effort?: string;
};
export type Progress = (event: {
  text?: string;
  activity?: string;
  model?: string;
}) => void;
export interface Adapter {
  mcps(cwd: string): unknown;
  tools(cwd: string, signal: AbortSignal): unknown;
  usage(cwd: string, signal: AbortSignal): unknown;
  models(cwd: string, signal: AbortSignal): Promise<unknown>;
  skills(cwd: string, signal: AbortSignal): Promise<unknown>;
  run(task: Task, signal: AbortSignal, progress: Progress): Promise<void>;
}
export function launch(
  command: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const child = spawn(command, args, {
    cwd,
    stdio: ["pipe", "pipe", "ignore"],
  });
  child.stdin.on("error", () => {}); // The process exit is reported by the protocol reader.
  const terminate = () => {
    child.kill("SIGTERM");
    const hard = setTimeout(() => child.kill("SIGKILL"), 2000);
    hard.unref();
    child.once("close", () => clearTimeout(hard));
  };
  const onAbort = () => {
    const grace = setTimeout(terminate, 1000);
    grace.unref();
    child.once("close", () => clearTimeout(grace));
  };
  signal.addEventListener("abort", onAbort, { once: true });
  child.once("close", () => signal.removeEventListener("abort", onAbort));
  return { child, terminate };
}
