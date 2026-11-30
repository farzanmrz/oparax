/** The name a bot carries from the + button until its setup conversation settles one. */
export const NEW_BOT_NAME = "New bot";

/** The four steps of a new bot's setup conversation, in order. */
export const SETUP_STEPS = ["who", "where", "name", "send"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/**
 * The step a bot in setup is on. The stored state has three values before `done`; the naming step
 * is the start of `send`, while the bot still carries the name the + button gave it.
 */
export function setupStepOf(setupState: string, name: string): SetupStep | null {
  if (setupState === "who" || setupState === "where") return setupState;
  if (setupState === "send") return name === NEW_BOT_NAME ? "name" : "send";
  return null;
}
