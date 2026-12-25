import { existsSync, readFileSync } from "node:fs";
// Starting all configured MCP servers here could recurse into this one.
export function mcps(paths: string[]) {
  return [...new Set(paths)].flatMap((path) => {
    if (!existsSync(path)) return [];
    try {
      return Object.keys(
        JSON.parse(readFileSync(path, "utf8").trim() || "{}").mcpServers ?? {},
      ).map((name) => ({ name, path }));
    } catch {
      throw Error(`Cannot read MCP configuration: ${path}`);
    }
  });
}

export const UNAVAILABLE = "Unavailable";
