import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const drive = vi.fn();
const track = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));
// The bot's computer is the outside service here: one browser command per call.
vi.mock("@/lib/computer/drive", () => ({ drive: (...a: unknown[]) => drive(...a) }));

const { driveCounted } = await import("@/lib/computer/visits");

const USER = "11111111-1111-4111-8111-111111111111";
const bot = { id: "33333333-3333-4333-8333-333333333333", user_id: USER };
const command = { action: "open", url: "https://www.linkedin.com/in/jane-doe" } as never;
const needed = { ok: false, error: "profile_needed", profile: "in:jane-doe" };

let counted: boolean;

beforeEach(() => {
  drive.mockReset();
  track.mockReset();
  counted = true;
  db = fakeDb({
    tables: {
      vault_logins: [{ user_id: USER, site: "linkedin.com", username: "Jane.Owner@Example.com" }],
    },
  });
  db.on("sb_bump_site_visit", () => counted);
});

describe("the LinkedIn daily count", () => {
  test("a command that needs no profile runs once and counts nothing", async () => {
    drive.mockResolvedValue({ ok: true, text: "feed" });
    expect(await driveCounted(bot, command)).toEqual({ ok: true, text: "feed" });
    expect(drive).toHaveBeenCalledTimes(1);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  test("a counted profile is opened by repeating the command once with exactly that profile", async () => {
    drive.mockResolvedValueOnce(needed).mockResolvedValueOnce({ ok: true, text: "Jane Doe, CEO" });
    expect(await driveCounted(bot, command)).toEqual({ ok: true, text: "Jane Doe, CEO" });
    expect(drive).toHaveBeenCalledTimes(2);
    // The repeat uses the computer already paid for, so a cap crossed meanwhile wastes no visit.
    expect(drive.mock.calls[1]).toEqual([
      bot,
      command,
      { approve: ["in:jane-doe"], capOnlySpend: true },
    ]);
  });

  test("the count is kept per saved login at the limit of 40", async () => {
    drive.mockResolvedValueOnce(needed).mockResolvedValueOnce({ ok: true });
    await driveCounted(bot, command);
    expect(db.rpc).toHaveBeenCalledWith("sb_bump_site_visit", {
      p_user: USER,
      p_site: "linkedin.com",
      p_identity: "jane.owner@example.com",
      p_max: 40,
    });
  });

  test.each([
    [
      "a login under a subdomain is found",
      [{ site: "uk.linkedin.com", username: "Uk@Example.com" }],
      "uk@example.com",
    ],
    [
      "the exact site wins over a subdomain",
      [
        { site: "uk.linkedin.com", username: "uk@example.com" },
        { site: "linkedin.com", username: "main@example.com" },
      ],
      "main@example.com",
    ],
    [
      "among subdomains the order is fixed",
      [
        { site: "www2.linkedin.com", username: "b@example.com" },
        { site: "de.linkedin.com", username: "a@example.com" },
      ],
      "a@example.com",
    ],
    ["a look-alike site is no login", [{ site: "notlinkedin.com", username: "x@example.com" }], ""],
  ])("%s", async (_name, logins, identity) => {
    db.rows("vault_logins").length = 0;
    for (const login of logins) db.rows("vault_logins").push({ user_id: USER, ...login });
    drive.mockResolvedValueOnce(needed).mockResolvedValueOnce({ ok: true });
    await driveCounted(bot, command);
    expect(db.rpc).toHaveBeenCalledWith(
      "sb_bump_site_visit",
      expect.objectContaining({ p_identity: identity }),
    );
  });

  test("a refused count answers the LinkedIn limit and never opens the profile", async () => {
    counted = false;
    drive.mockResolvedValue(needed);
    expect(await driveCounted(bot, command)).toEqual({ ok: false, error: "linkedinCapReached" });
    expect(drive).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("cap_reached", { limit: "linkedin" }, USER);
  });

  test("without a saved login the count is kept under an empty identity", async () => {
    db.rows("vault_logins").length = 0;
    drive.mockResolvedValueOnce(needed).mockResolvedValueOnce({ ok: true });
    await driveCounted(bot, command);
    expect(db.rpc).toHaveBeenCalledWith(
      "sb_bump_site_visit",
      expect.objectContaining({ p_identity: "" }),
    );
  });
});
