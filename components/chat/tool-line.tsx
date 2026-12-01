"use client";

import type { EveToolPart } from "eve/react";
import { Tool, ToolContent, ToolHeader } from "@/components/ai-elements/tool";

type AiState =
  | "input-streaming"
  | "input-available"
  | "approval-requested"
  | "output-available"
  | "output-error"
  | "output-denied";

/** Eve's call states in the words AI Elements' header shows. */
function aiState(part: EveToolPart): AiState {
  switch (part.state) {
    case "streaming":
    case "requested":
      return "input-streaming";
    case "approval":
      return "approval-requested";
    case "running":
    case "blocked":
      return "input-available";
    case "completed":
      return "output-available";
    case "rejected":
      return "output-denied";
    default:
      return "output-error";
  }
}

/** One collapsed line per call the bot made, with its error when it failed. */
export function ToolLine({ part }: { readonly part: EveToolPart }) {
  const error = part.state === "failed" ? part.error?.message : undefined;
  return (
    <Tool className="mb-0 border-line bg-transparent">
      <ToolHeader
        type="dynamic-tool"
        toolName={part.name}
        title={part.label}
        state={aiState(part)}
        className="p-2.5 text-t2"
      />
      {error ? <ToolContent className="p-3 text-[13px] text-t2">{error}</ToolContent> : null}
    </Tool>
  );
}
