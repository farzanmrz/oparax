import { MODEL_PRICES } from "@/lib/limits";

/** cogs.md section 1 prices, at the tier the call's context size falls in. */
export function estimateModelUsd(usage: {
  inputTokens?: number;
  outputTokens?: number;
  cacheRead?: number;
}): number {
  const input = usage.inputTokens ?? 0;
  const cached = Math.min(usage.cacheRead ?? 0, input);
  const tier = input > MODEL_PRICES.tierTokens ? MODEL_PRICES.high : MODEL_PRICES.low;
  return (
    ((input - cached) * tier.input +
      cached * tier.cachedRead +
      (usage.outputTokens ?? 0) * tier.output) /
    1e6
  );
}
