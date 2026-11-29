import { defineAgent } from "eve";
import { MODEL_ID } from "@/lib/limits";

export default defineAgent({
  // A static Gateway id: Eve gives its search tool only to a model it can read here, never to one
  // a dynamic resolver picks (node_modules/eve/docs/concepts/built-in-tools.md).
  model: MODEL_ID,
  // Eve's shell, file, fetch and delegation tools are never offered; tools live in agent/tools/.
  defaultTools: false,
  limits: {
    // A bot's conversation never expires.
    sessionTimeoutMs: false,
    // The account's daily cap (agent/hooks/cap.ts) is the only spending stop; Eve's own budget
    // prompt has no screen here.
    sessionUsage: false,
  },
  // Search belongs to bot sessions. Eve's docs say provider-executed tools are not gated by this
  // policy (tools/human-in-the-loop.md), so the memory and timer prompts also say not to search.
  approval: ({ session, toolName }) => {
    if (toolName !== "web_search") return undefined;
    const mode = session.auth.current?.attributes.mode;
    return mode === "memory" || mode === "timer"
      ? { type: "denied", reason: "Search is not available in this conversation." }
      : undefined;
  },
  experimental: {
    workflow: {
      // Private sessions otherwise request deletion when they end, and a finished conversation's
      // history must stay readable (agent-config.md, "Run data retention").
      retention: "default",
    },
  },
});
