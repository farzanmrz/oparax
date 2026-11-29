import { defineAgent } from "eve";
import { MODEL_ID } from "@/lib/limits";

export default defineAgent({
  // A static Gateway id: Eve gives its search tool only to a model it can read here, never to one
  // a dynamic resolver picks (node_modules/eve/docs/concepts/built-in-tools.md).
  model: MODEL_ID,
  // Eve's shell, file, fetch and delegation tools are never offered; tools live in agent/tools/.
  defaultTools: false,
  // jsdom reads its default stylesheet from a path beside its own files at load time, so bundled
  // into Eve's output it fails with ENOENT; kept external it resolves from its package.
  build: { externalDependencies: ["jsdom"] },
  limits: {
    // A bot's conversation never expires.
    sessionTimeoutMs: false,
    // The account's daily cap (agent/hooks/cap.ts) is the only spending stop; Eve's own budget
    // prompt has no screen here.
    sessionUsage: false,
  },
  // No approval policy keeps search out of memory and timer sessions: the Gateway runs web_search
  // itself (a provider-executed tool in @ai-sdk/gateway), and Eve's agent policy does not gate
  // provider-executed tools (tools/human-in-the-loop.md, "Gate every call from one policy"). The
  // memory and timer prompts say not to search, and a search made anyway is counted in the ledger.
  experimental: {
    workflow: {
      // Private sessions otherwise request deletion when they end, and a finished conversation's
      // history must stay readable (agent-config.md, "Run data retention").
      retention: "default",
    },
  },
});
