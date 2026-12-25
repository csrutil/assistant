import { adapters } from "./adapters/index.js";
import { agents, type Task } from "./agent.js";
import { execute } from "./tasks.js";

const agent = agents.parse(process.argv[2]);
process.once("message", (task: Task) =>
  execute(agent, adapters[agent], process.argv[3], task),
);
