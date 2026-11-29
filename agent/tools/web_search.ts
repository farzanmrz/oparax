import { webSearch } from "eve/tools/web_search";

// AI Gateway runs Parallel for any Gateway model with the Gateway's own credentials, so Grok gets
// search without another key (node_modules/eve/docs/concepts/built-in-tools.md, "web_search").
// This is Eve's static definition: its dynamic wrapper takes only tools we author, so the agent's
// approval policy in agent/agent.ts keeps search out of memory and timer sessions.
export default webSearch({ provider: "parallel" });
