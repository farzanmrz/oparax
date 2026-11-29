import "server-only";

/** Where this server reaches itself: APP_ORIGIN on a deployment, the dev server on localhost. */
export function appOrigin(): string {
  return process.env.APP_ORIGIN || "http://localhost:3000";
}
