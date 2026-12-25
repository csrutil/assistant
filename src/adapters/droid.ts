import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import type { Adapter } from "../agent.js";
import { mcps, UNAVAILABLE } from "../discovery.js";
import { acpAdapter } from "../protocols/acp.js";

const exec = promisify(execFile);
export const droid: Adapter = {
  ...acpAdapter("droid", ["acp", "--require-folder-trust"], "normal", (cwd) => [
    join(cwd, ".factory"),
    join(homedir(), ".factory"),
  ]),
  mcps: (cwd) =>
    mcps([
      join(homedir(), ".factory/mcp.json"),
      join(cwd, ".factory/mcp.json"),
    ]),
  tools: droidTools,
  usage: droidUsage,
};
async function droidTools(cwd: string, signal: AbortSignal) {
  try {
    const { stdout } = await exec(
      "droid",
      ["exec", "--list-tools", "--require-folder-trust"],
      { cwd, signal },
    );
    const tools = Array.from(
      stdout.matchAll(/^\s*• (\S+).*?status: (\w+)/gm),
      ([, name, status]) => ({ name, status }),
    );
    if (!tools.length) throw Error();
    return tools;
  } catch {
    return UNAVAILABLE;
  }
}

// Droid exposes account limits in its interactive UI, not in the ACP session
// token counters. Only read quota rows, never forward terminal captures.
export function quotaPage(screen: string) {
  const plan = screen.match(/◉ (Standard|Droid Core|Extra Usage)/)?.[1];
  if (!plan || !screen.includes("Rate limits")) return;
  const windows = Array.from(
    screen.matchAll(
      /^│\s*(5-hour|Weekly|Monthly) +(\d+)% left *(?:↻ *([^│\n]+))?/gm,
    ),
    ([, label, left, reset]) =>
      `${label} ${left}% left${reset ? ` (resets in ${reset.trim()})` : ""}`,
  );
  if (plan !== "Extra Usage" && !windows.length) return;
  return { plan, windows };
}
async function droidUsage(cwd: string, signal: AbortSignal) {
  const socket = `assistant-${randomUUID()}`;
  const options = ["-L", socket, "-f", "/dev/null"];
  const run = (...args: string[]) =>
    exec("tmux", [...options, ...args], { cwd, signal });
  const plans = new Map<string, string>();
  try {
    await run(
      "new-session",
      "-d",
      "-x",
      "155",
      "-y",
      "52",
      "--",
      "droid",
      "/limits",
    );
    const deadline = Date.now() + 12000;
    const visited = new Set<string>();
    while (Date.now() < deadline) {
      const page = quotaPage((await run("capture-pane", "-p")).stdout);
      if (page && !visited.has(page.plan)) {
        visited.add(page.plan);
        if (page.windows.length) plans.set(page.plan, page.windows.join(" · "));
        if (plans.size === 2 || visited.size === 3) break;
        await run("send-keys", "Tab");
      }
      await wait(200, undefined, { signal });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return UNAVAILABLE;
  } finally {
    await exec("tmux", [...options, "kill-server"], { timeout: 2000 }).catch(
      () => {},
    );
  }
  if (!plans.size) return UNAVAILABLE;
  return Array.from(plans, ([name, windows]) => `${name}: ${windows}`).join(
    "\n",
  );
}
