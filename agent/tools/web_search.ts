import { webSearch } from "eve/tools/web_search";

// AI Gateway runs Parallel for any Gateway model with the Gateway's own credentials, so Grok gets
// search without another key (node_modules/eve/docs/concepts/built-in-tools.md, "web_search").
// This is Eve's static definition: its dynamic wrapper takes only tools we author, and no approval
// policy gates a provider-run tool, so only the memory and timer prompts keep search out of those
// sessions (agent/agent.ts).
export default webSearch({ provider: "parallel" });
