import { handleSchedule } from "@vercel/schedules";
import { appOrigin } from "@/lib/agent/ticket";

const JOB_PATHS = ["/api/jobs/mail", "/api/jobs/follow-ups", "/api/jobs/computers"] as const;

// A private schedule target: only Vercel's scheduler can invoke it, so it carries no bearer check
// of its own. The job routes it calls are public and check CRON_SECRET themselves.
export const POST = handleSchedule(async (metadata) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("tick: CRON_SECRET is not set");
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;

  const results = await Promise.all(
    JOB_PATHS.map(async (path) => {
      try {
        const response = await fetch(new URL(path, appOrigin()), {
          method: "GET",
          headers,
          redirect: "error",
          cache: "no-store",
        });
        await response.body?.cancel();
        return { path, status: response.status };
      } catch (error) {
        return { path, status: 0, error: String(error) };
      }
    }),
  );
  console.log("tick", metadata.executionId, JSON.stringify(results));
  // Throwing marks the run failed in the schedule's history, a missing route included.
  const failed = results.filter((result) => result.status < 200 || result.status >= 300);
  if (failed.length > 0) {
    throw new Error(
      `tick: ${failed.map((result) => `${result.path} ${result.status}`).join(", ")}`,
    );
  }
});
