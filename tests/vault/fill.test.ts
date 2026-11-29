import { beforeEach, describe, expect, test, vi } from "vitest";

const drive = vi.fn();
const fillOnComputer = vi.fn();
const flags: boolean[] = [];
const rpc = vi.fn();
let loginRow: { version: number } | null = null;

vi.mock("@/lib/computer/drive", () => ({ drive: (...args: unknown[]) => drive(...args) }));
vi.mock("@/lib/computer/fill", () => ({
  fillOnComputer: (...args: unknown[]) => fillOnComputer(...args),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc,
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: loginRow, error: null }),
        update: (patch: { filling: boolean }) => {
          flags.push(patch.filling);
          return { eq: async () => ({ error: null }) };
        },
      };
      return chain;
    },
  }),
}));

const { fillAnswer, fillLogin, onSite } = await import("@/lib/vault/fill");

const BOT = { id: "33333333-3333-4333-8333-333333333333", user_id: "u" };
const LOGIN = {
  id: "22222222-2222-4222-8222-222222222222",
  site: "linkedin.com",
  username: "me@example.com",
  version: 2,
  secret_id: "s",
};
const PASSWORD = "correct horse battery staple";

beforeEach(() => {
  drive.mockReset();
  fillOnComputer.mockReset();
  rpc.mockReset();
  flags.length = 0;
  loginRow = { version: 2 };
  rpc.mockResolvedValue({ data: PASSWORD, error: null });
  fillOnComputer.mockResolvedValue("signed_in");
});

describe("on the site", () => {
  test("the site, www and subdomains count; look-alikes and blank pages do not", () => {
    expect(onSite("https://www.linkedin.com/feed/", "linkedin.com")).toBe(true);
    expect(onSite("https://uk.linkedin.com/", "linkedin.com")).toBe(true);
    expect(onSite("https://linkedin.com.evil.example/", "linkedin.com")).toBe(false);
    expect(onSite("https://notlinkedin.com/", "linkedin.com")).toBe(false);
    expect(onSite("about:blank", "linkedin.com")).toBe(false);
    expect(onSite(undefined, "linkedin.com")).toBe(false);
  });
});

describe("filling a login", () => {
  test("already on the site: fills there without opening anything", async () => {
    drive.mockResolvedValue({ ok: true, url: "https://www.linkedin.com/login" });
    expect(await fillLogin(BOT, LOGIN)).toBe("signed_in");
    expect(drive).toHaveBeenCalledTimes(1);
    expect(fillOnComputer).toHaveBeenCalledWith(BOT, {
      site: "linkedin.com",
      username: "me@example.com",
      password: PASSWORD,
    });
  });

  test("elsewhere: opens the site's home page first", async () => {
    drive
      .mockResolvedValueOnce({ ok: true, url: "https://example.com/" })
      .mockResolvedValueOnce({ ok: true, url: "https://www.linkedin.com/" });
    await fillLogin(BOT, LOGIN);
    expect(drive).toHaveBeenLastCalledWith(
      BOT,
      { cmd: "open", url: "https://linkedin.com/" },
      { capOnlySpend: true },
    );
  });

  test("a cap reached during the fill answers capReached, not failed", async () => {
    drive.mockResolvedValue({ ok: false, error: "capReached" });
    expect(await fillLogin(BOT, LOGIN)).toBe("capReached");
    drive
      .mockResolvedValueOnce({ ok: true, url: "https://example.com/" })
      .mockResolvedValueOnce({ ok: false, error: "capReached" });
    expect(await fillLogin(BOT, LOGIN)).toBe("capReached");
    expect(fillOnComputer).not.toHaveBeenCalled();
    expect(fillAnswer("capReached", "linkedin.com")).toMatchObject({ code: "capReached" });
  });

  test("the owner holding control means the owner is needed, and nothing is typed", async () => {
    drive.mockResolvedValue({ ok: false, error: "busy" });
    expect(await fillLogin(BOT, LOGIN)).toBe("needs_owner");
    expect(fillOnComputer).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  test("a site that will not open fails without reading the password", async () => {
    drive
      .mockResolvedValueOnce({ ok: true, url: "about:blank" })
      .mockResolvedValueOnce({ ok: false, error: "failed" });
    expect(await fillLogin(BOT, LOGIN)).toBe("failed");
    expect(rpc).not.toHaveBeenCalled();
  });

  test("the preview pause is set first and cleared even when the fill throws", async () => {
    drive.mockResolvedValue({ ok: true, url: "https://linkedin.com/" });
    fillOnComputer.mockRejectedValue(new Error("boom"));
    await expect(fillLogin(BOT, LOGIN)).rejects.toThrow();
    expect(flags).toEqual([true, false]);
  });

  test("the password never reaches the browser command", async () => {
    drive.mockResolvedValue({ ok: true, url: "https://example.com/" });
    await fillLogin(BOT, LOGIN);
    expect(JSON.stringify(drive.mock.calls)).not.toContain(PASSWORD);
  });
});

describe("a login that moved after the password was read", () => {
  test("a newer version types nothing", async () => {
    drive.mockResolvedValue({ ok: true, url: "https://linkedin.com/" });
    loginRow = { version: 3 };
    expect(await fillLogin(BOT, LOGIN)).toBe("login_changed");
    expect(fillOnComputer).not.toHaveBeenCalled();
  });

  test("a deleted login types nothing", async () => {
    drive.mockResolvedValue({ ok: true, url: "https://linkedin.com/" });
    loginRow = null;
    expect(await fillLogin(BOT, LOGIN)).toBe("login_changed");
    expect(fillOnComputer).not.toHaveBeenCalled();
  });
});

describe("answers to the model", () => {
  test("only needs_owner shows the take-control note; none carries a password", () => {
    expect(fillAnswer("needs_owner", "linkedin.com")).toMatchObject({
      card: "note",
      code: "needsOwner",
    });
    for (const result of ["signed_in", "wrong_site", "failed"] as const) {
      expect(fillAnswer(result, "linkedin.com").card).toBeUndefined();
    }
  });
});

describe("https only", () => {
  test("a page on the login's site over plain http is not on the site", () => {
    expect(onSite("http://www.linkedin.com/login", "linkedin.com")).toBe(false);
  });

  test("on the site over plain http: the https site is opened before anything is typed", async () => {
    drive
      .mockResolvedValueOnce({ ok: true, url: "http://www.linkedin.com/login" })
      .mockResolvedValueOnce({ ok: true, url: "https://www.linkedin.com/" });
    await fillLogin(BOT, LOGIN);
    expect(drive).toHaveBeenCalledTimes(2);
    expect(drive).toHaveBeenLastCalledWith(
      BOT,
      { cmd: "open", url: "https://linkedin.com/" },
      { capOnlySpend: true },
    );
  });
});
