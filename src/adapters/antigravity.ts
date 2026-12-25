import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Adapter } from "../agent.js";
import { mcps, UNAVAILABLE } from "../discovery.js";
import { acpAdapter } from "../protocols/acp.js";

const exec = promisify(execFile);
export const antigravity: Adapter = {
  ...acpAdapter("agy", ["acp"], "default", () => [
    join(homedir(), ".gemini", "antigravity"),
  ]),
  mcps: () => mcps([join(homedir(), ".gemini/config/mcp_config.json")]),
  tools: () => UNAVAILABLE,
  usage,
};
async function usage(cwd: string, signal: AbortSignal) {
  try {
    const { stdout } = await exec("agy", ["usage", "--json"], { cwd, signal });
    const data = JSON.parse(stdout);
    if (data.status !== "SUCCESS" || !data.response) throw Error();
    return data.response;
  } catch {
    return UNAVAILABLE;
  }
}
