import "server-only";

import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { type NetworkPolicy, Sandbox } from "@vercel/sandbox";
import { appOrigin } from "@/lib/agent/ticket";
import { track } from "@/lib/analytics/events";
import { DRIVER_CJS } from "@/lib/computer/runtime/driver";
import { JOB_SH } from "@/lib/computer/runtime/job";
import { PROXY_CJS } from "@/lib/computer/runtime/proxy";
import { START_SH } from "@/lib/computer/runtime/start";
import {
  COMPUTER_BOUND_USD_PER_HOUR,
  COMPUTER_EXTEND_MINUTES,
  COMPUTER_IDLE_MINUTES,
} from "@/lib/limits";
import { reportServerLog } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";
import { overCap, recordUsage } from "@/lib/usage/ledger";

/** Every bot computer's name starts here; main's desktops use other prefixes and are never touched. */
export const COMPUTER_PREFIX = "oparax-bot-";
const PROXY_PORT = 6080;
const MINUTE = 60_000;
/** A cold computer installs its packages and browser first; that has to fit inside one tool call. */
const START_WAIT_MS = 240_000;
const POLL_MS = 2_000;
/** Longer than a whole start, so a live starter never loses its claim to a waiting caller. */
const START_CLAIM_SECONDS = 360;
/**
 * Assistant's default: the least of the shared wait-and-start time a caller must have left to
 * start a computer itself; with less, it answers computerFailed rather than run past its budget.
 */
const START_MIN_MS = 120_000;

// The computer reaches the public web only: never this platform's private, loopback or link-local
// ranges. The browser's own navigation policy (runtime/driver.ts) refuses the same hosts, and is
// the only guard for IPv6: Vercel accepts IPv4 ranges here and answers 400 "Invalid CIDR" to any
// IPv6 range, which made every computer fail to start (measured November 30, 2026).
export const NETWORK_POLICY: NetworkPolicy = {
  allow: ["*"],
  subnets: {
    deny: [
      "10.0.0.0/8",
      "172.16.0.0/12",
      "192.168.0.0/16",
      "100.64.0.0/10",
      "127.0.0.0/8",
      "169.254.0.0/16",
      "0.0.0.0/8",
    ],
  },
};

type BotRef = Pick<Tables<"bots">, "id" | "user_id">;
export type Computer = { vm: Sandbox; dir: string; endpoint: string; grantedUntil: number };
export type Reached =
  | { ok: true; computer: Computer; extended: boolean; capped: boolean }
  | { ok: false; error: "capReached" | "computerFailed" };
/**
 * `capOnlySpend` lets a caller keep using a computer that is already paid for after the day's cap:
 * the cap then refuses only a start. Every other caller is refused at the cap on entry (shared.md).
 */
type ReachOptions = { capOnlySpend?: boolean };

export function computerName(botId: string): string {
  return `${COMPUTER_PREFIX}${botId}`;
}

/** Running only while ready and granted; anything else is asleep (no stored value says running). */
export function isRunning(row: Pick<Tables<"computers">, "status" | "granted_until"> | null) {
  return (
    row?.status === "ready" &&
    row.granted_until !== null &&
    Date.parse(row.granted_until) > Date.now()
  );
}

export function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * The preview token of one grant period: it changes whenever the stop time does, so it stops
 * working when the period ends. Only its digest enters the computer.
 */
export function previewToken(botId: string, grantedUntil: number): string {
  const secret = process.env.BOT_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("computer: BOT_SESSION_SECRET is not set");
  return createHmac("sha256", secret).update(`shot:${botId}:${grantedUntil}`).digest("base64url");
}

function usd(ms: number): number {
  return (Math.max(0, ms) / 3_600_000) * COMPUTER_BOUND_USD_PER_HOUR;
}

// One release directory per runtime content, so a changed script installs beside the old one and a
// warm computer never runs a half-written copy.
const RUNTIME = (() => {
  const files = [
    { name: "job.sh", content: JOB_SH },
    { name: "start.sh", content: START_SH },
    { name: "proxy.cjs", content: PROXY_CJS },
    { name: "driver.cjs", content: DRIVER_CJS },
  ];
  const hash = createHash("sha256");
  for (const file of files) hash.update(file.name).update(file.content);
  return { files, dir: `.oparax-runtime-${hash.digest("hex").slice(0, 16)}` };
})();

async function installRuntime(vm: Sandbox): Promise<string> {
  const { files, dir } = RUNTIME;
  if ((await vm.runCommand("test", ["-s", `${dir}/driver.cjs`])).exitCode === 0) return dir;
  const staging = `${dir}-${randomBytes(8).toString("hex")}`;
  const created = await vm.runCommand("mkdir", ["-m", "700", staging]);
  if (created.exitCode !== 0) throw new Error("computer: runtime staging failed");
  await vm.writeFiles(
    files.map((file) => ({ path: `${staging}/${file.name}`, content: Buffer.from(file.content) })),
  );
  // Publish atomically; a concurrent install that won the rename leaves its copy in place.
  const installed = await vm.runCommand("bash", [
    "-c",
    'mv -T -- "$1" "$2" 2>/dev/null || { test -s "$2/driver.cjs" && rm -r -- "$1"; }',
    "publish",
    staging,
    dir,
  ]);
  if (installed.exitCode !== 0) throw new Error("computer: runtime install failed");
  return dir;
}

/** Starts the display, the browser and the proxy once per machine, shared by concurrent callers. */
async function startRuntime(vm: Sandbox, dir: string, deadline: number): Promise<boolean> {
  let mode = "fresh";
  while (Date.now() < deadline) {
    const check = await vm.runCommand("bash", [`${dir}/job.sh`, "inspect", mode]);
    mode = "poll";
    if (check.exitCode !== 0) return false;
    const phase = (await check.stdout()).trim();
    if (phase === "ready") return true;
    if (phase === "failed") return false;
    if (/^launch [12]$/.test(phase)) {
      await vm.runCommand({
        cmd: "bash",
        args: [`${dir}/job.sh`, "boot", phase.slice(-1)],
        detached: true,
      });
    } else if (phase !== "starting") {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return false;
}

/**
 * Writes one small file under the computer's private state folder, atomically. Only digests,
 * expiry times and the app's origin are ever written; never a secret of the app. Each write has
 * its own temporary file beside the target, so two writes at once never collide.
 */
export async function writeState(vm: Sandbox, file: string, content: string): Promise<void> {
  const done = await vm.runCommand("bash", [
    "-c",
    'umask 077 && p="$HOME/.oparax/$1" && mkdir -p "$(dirname "$p")" && t=$(mktemp "$p.XXXXXX") && { printf %s "$2" > "$t" && mv -f "$t" "$p" || { rm -f -- "$t"; exit 1; }; }',
    "state",
    file,
    content,
  ]);
  if (done.exitCode !== 0) throw new Error(`computer: writing ${file} failed`);
}

export async function removeState(vm: Sandbox, file: string): Promise<void> {
  const done = await vm.runCommand("bash", ["-c", 'rm -f -- "$HOME/.oparax/$1"', "state", file]);
  if (done.exitCode !== 0) throw new Error(`computer: removing ${file} failed`);
}

async function readRow(botId: string): Promise<Tables<"computers"> | null> {
  const { data, error } = await createAdminClient()
    .from("computers")
    .select("*")
    .eq("bot_id", botId)
    .maybeSingle();
  if (error) throw new Error(`computer: row read failed: ${error.message}`);
  return data;
}

async function writeRow(bot: BotRef, patch: Partial<Tables<"computers">>): Promise<void> {
  const { error } = await createAdminClient()
    .from("computers")
    .upsert(
      { bot_id: bot.id, user_id: bot.user_id, ...patch, updated_at: new Date().toISOString() },
      { onConflict: "bot_id" },
    );
  if (error) throw new Error(`computer: row write failed: ${error.message}`);
}

/**
 * The only code that reaches a bot's sandbox by name (S14). It checks the daily cap, starts or
 * resumes the computer, extends a running one that is close to stopping, records the granted
 * minutes and stores the stop time the SDK reports. No extension is bought over the cap.
 */
export async function reachComputer(bot: BotRef, options: ReachOptions = {}): Promise<Reached> {
  if (await capRefuses(bot, options)) return { ok: false, error: "capReached" };
  // Waiting for another caller's start and making one's own share this one budget, so a call
  // never runs past it and the start claim always outlives it.
  const deadline = Date.now() + START_WAIT_MS;
  let wasRunning = isRunning(await readRow(bot.id));
  // Claim or wait: one caller starts a sleeping computer; the others wait for its claim, then find
  // it running. Only the caller that starts it may stop the machine or mark it failed, so a second
  // caller's failure never shuts down or fails the computer the first one is using.
  let holder: string | null = null;
  if (!wasRunning) {
    try {
      holder = await claimStart(bot.id, deadline);
    } catch (error) {
      reportServerLog(
        "computer: start claim failed",
        { error, scope: "computer" },
        {
          distinctId: bot.user_id,
        },
      );
      return { ok: false, error: "computerFailed" };
    }
    if (!holder) return { ok: false, error: "computerFailed" };
  }
  let vm: Sandbox | null = null;
  let starting = false;
  try {
    if (holder) {
      wasRunning = isRunning(await readRow(bot.id));
      if (!wasRunning && deadline - Date.now() < START_MIN_MS) {
        return { ok: false, error: "computerFailed" };
      }
      // The wait can outlast the machine and cross the cap: both are checked again right before a
      // create or resume, so a stopped machine is resumed only within the cap.
      if (await capRefuses(bot, options)) return { ok: false, error: "capReached" };
      starting = !wasRunning;
      if (starting) await writeRow(bot, { status: "starting" });
    } else if (await capRefuses(bot, options)) {
      // The row read ready, but the machine may have stopped since: getOrCreate would resume it, so
      // the live machine and the cap are checked again here too.
      return { ok: false, error: "capReached" };
    }
    vm = await Sandbox.getOrCreate({
      name: computerName(bot.id),
      resume: true,
      persistent: true,
      ports: [PROXY_PORT],
      resources: { vcpus: 2 },
      timeout: COMPUTER_IDLE_MINUTES * MINUTE,
      keepLastSnapshots: { count: 1 },
      networkPolicy: NETWORK_POLICY,
    });
    const session = vm.currentSession().sessionId;
    let until = vm.expiresAt?.getTime();
    if (!until) throw new Error("computer: the SDK reported no stop time");
    // A session's first minutes are recorded once, however many callers reach it, and before the
    // runtime is installed: start-up time and a start that fails are spending too.
    await recordUsage({
      userId: bot.user_id,
      botId: bot.id,
      kind: "computer",
      usd: usd(until - Date.now()),
      basis: "bound",
      externalId: `computer:${session}`,
    });
    const endpoint = new URL(vm.domain(PROXY_PORT));
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) {
      throw new Error("computer: the computer's address is not plain https");
    }
    const dir = await installRuntime(vm);
    if (!(await startRuntime(vm, dir, deadline)))
      throw new Error("computer: the runtime did not start");

    const bought = await extendIfShort(bot, vm, until);
    until = bought.until;
    const { extended, capped } = bought;
    await writeState(
      vm,
      "config.json",
      JSON.stringify({ origin: appOrigin(), shot: digest(previewToken(bot.id, until)), until }),
    );
    await writeRow(bot, {
      status: "ready",
      granted_until: new Date(until).toISOString(),
      endpoint: endpoint.origin,
      last_active_at: new Date().toISOString(),
    });
    if (!wasRunning) track("computer_started", {}, bot.user_id);
    return {
      ok: true,
      computer: { vm, dir, endpoint: endpoint.origin, grantedUntil: until },
      extended,
      capped,
    };
  } catch (error) {
    reportServerLog(
      "computer: start failed",
      { error, scope: "computer" },
      {
        distinctId: bot.user_id,
      },
    );
    // A machine this call started is shut down so a failed start stops costing; one that was
    // already running, or that another caller has since made ready, keeps running. A reread that
    // fails changes nothing, and a failed stop or cleanup write still answers the start.
    if (starting) {
      const reread = await readRow(bot.id).then(
        (row) => ({ ok: true as const, row }),
        () => ({ ok: false as const }),
      );
      if (reread.ok && !isRunning(reread.row)) {
        if (vm) await vm.stop().catch(() => {});
        await writeRow(bot, { status: "failed" }).catch((failure) =>
          reportServerLog(
            "computer: failed mark not written",
            { error: failure, scope: "computer" },
            {
              distinctId: bot.user_id,
            },
          ),
        );
      }
    }
    return { ok: false, error: "computerFailed" };
  } finally {
    if (holder) await releaseStart(bot.id, holder);
  }
}

/** Short: it covers one reread, one purchase and one more reread of the stop time. */
const EXTEND_CLAIM_SECONDS = 60;

/**
 * Buys more time for a computer close to stopping, one caller at a time per computer: a caller
 * that cannot get the short claim buys nothing. Inside it the SDK's stop time and the cap are read
 * again, so time another caller just bought is not bought twice. The purchase is counted the
 * moment it succeeds, before the stop time is read again.
 */
async function extendIfShort(
  bot: BotRef,
  vm: Sandbox,
  until: number,
): Promise<{ until: number; extended: boolean; capped: boolean }> {
  const short = (stop: number) => stop - Date.now() < COMPUTER_EXTEND_MINUTES * MINUTE;
  if (!short(until)) return { until, extended: false, capped: false };
  const admin = createAdminClient();
  const job = `computer-extend:${bot.id}`;
  const holder = randomUUID();
  const { data: held, error } = await admin.rpc("sb_claim_run", {
    p_job: job,
    p_run_id: holder,
    p_ttl_seconds: EXTEND_CLAIM_SECONDS,
  });
  if (error || !held) return { until, extended: false, capped: false };
  const stopTime = async () => {
    const stop = (await Sandbox.get({ name: computerName(bot.id), resume: false })).expiresAt;
    if (!stop) throw new Error("computer: the SDK reported no stop time");
    return stop.getTime();
  };
  try {
    const now = await stopTime();
    if (!short(now)) return { until: now, extended: false, capped: false };
    // A slow start can cross the cap; time already paid for stays usable, no more is bought.
    if (await overCap(bot.user_id)) return { until: now, extended: false, capped: true };
    const added = COMPUTER_IDLE_MINUTES * MINUTE - (now - Date.now());
    await vm.extendTimeout(added);
    await recordUsage({
      userId: bot.user_id,
      botId: bot.id,
      kind: "computer",
      usd: usd(added),
      basis: "bound",
    });
    // The stored stop time is the one the SDK reports after the extension, never our sum.
    return { until: await stopTime(), extended: true, capped: false };
  } finally {
    await admin.rpc("sb_release_run", { p_job: job, p_run_id: holder });
  }
}

/**
 * Over the cap, nothing new is spent: a caller may only use a machine that is live and paid for,
 * and only when it asks for no more (`capOnlySpend`).
 */
async function capRefuses(bot: BotRef, options: ReachOptions): Promise<boolean> {
  const refuse = options.capOnlySpend ? !(await liveSandbox(bot.id)) : true;
  if (!refuse || !(await overCap(bot.user_id))) return false;
  track("cap_reached", { limit: "spend" }, bot.user_id);
  return true;
}

/** The start claim's id once held, or null when another start held it until the deadline. */
async function claimStart(botId: string, deadline: number): Promise<string | null> {
  const holder = randomUUID();
  for (;;) {
    const { data, error } = await createAdminClient().rpc("sb_claim_run", {
      p_job: `computer:${botId}`,
      p_run_id: holder,
      p_ttl_seconds: START_CLAIM_SECONDS,
    });
    if (error) throw new Error(`computer: start claim failed: ${error.message}`);
    if (data) return holder;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

async function releaseStart(botId: string, holder: string): Promise<void> {
  // A release that fails leaves the claim to expire on its own.
  await createAdminClient().rpc("sb_release_run", { p_job: `computer:${botId}`, p_run_id: holder });
}

/**
 * The computer only while it already runs, for handing control back: no cap check, no start and
 * no extension, so a closing tab never keeps a computer awake. Null when it is asleep.
 */
export async function runningComputer(
  bot: BotRef,
): Promise<{ vm: Sandbox; endpoint: string } | null> {
  const row = await readRow(bot.id);
  if (!isRunning(row) || !row?.endpoint) return null;
  const vm = await liveSandbox(bot.id);
  return vm ? { vm, endpoint: row.endpoint } : null;
}

/**
 * The sandbox only while it really runs with more than a moment left; null when it is stopped or
 * cannot be read. A stopped sandbox would resume on the next command, so it is checked first.
 */
export async function liveSandbox(botId: string): Promise<Sandbox | null> {
  try {
    const vm = await Sandbox.get({ name: computerName(botId), resume: false });
    return vm.status === "running" && (vm.expiresAt?.getTime() ?? 0) > Date.now() + 10_000
      ? vm
      : null;
  } catch {
    return null;
  }
}

/** S14: makes sure the bot's computer runs, within the daily cap. */
export async function ensureComputer(
  bot: BotRef,
  options: ReachOptions = {},
): Promise<{ ok: true } | { ok: false; error: "capReached" | "computerFailed" }> {
  const reached = await reachComputer(bot, options);
  return reached.ok ? { ok: true } : reached;
}
