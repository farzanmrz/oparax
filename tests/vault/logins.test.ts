import { beforeEach, describe, expect, test, vi } from "vitest";

const rpc = vi.fn();
const track = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/analytics/events", () => ({ track: (...args: unknown[]) => track(...args) }));

const { addLogin, addLoginSchema, deleteLogin, isLinkedInSite, replacePassword, siteSchema } =
  await import("@/lib/vault/logins");

const USER = "11111111-1111-4111-8111-111111111111";
const LOGIN = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  rpc.mockReset();
  track.mockReset();
});

describe("site", () => {
  test("is a lowercase host name with one spelling", () => {
    expect(siteSchema.parse(" LinkedIn.com ")).toBe("linkedin.com");
    expect(siteSchema.parse("www.LinkedIn.com")).toBe("linkedin.com");
    expect(siteSchema.parse("app.example.co.uk")).toBe("app.example.co.uk");
  });

  test("refuses an address, a path, a port or a bare word", () => {
    for (const bad of [
      "https://linkedin.com",
      "linkedin.com/in/x",
      "example.com:8080",
      "intranet",
      "",
    ]) {
      expect(siteSchema.safeParse(bad).success).toBe(false);
    }
  });

  test("LinkedIn and its subdomains get the warning, look-alikes do not", () => {
    expect(isLinkedInSite("linkedin.com")).toBe(true);
    expect(isLinkedInSite("uk.linkedin.com")).toBe(true);
    expect(isLinkedInSite("notlinkedin.com")).toBe(false);
  });
});

describe("login input", () => {
  const good = { site: "example.com", label: "Work", username: "me@example.com", password: "pw" };

  test("accepts the limits and refuses past them", () => {
    expect(addLoginSchema.safeParse(good).success).toBe(true);
    expect(addLoginSchema.safeParse({ ...good, label: "x".repeat(61) }).success).toBe(false);
    expect(addLoginSchema.safeParse({ ...good, username: "x".repeat(201) }).success).toBe(false);
    expect(addLoginSchema.safeParse({ ...good, password: "x".repeat(201) }).success).toBe(false);
    expect(addLoginSchema.safeParse({ ...good, password: "" }).success).toBe(false);
  });

  test("refuses fields it does not know", () => {
    expect(addLoginSchema.safeParse({ ...good, secret_id: LOGIN }).success).toBe(false);
  });
});

describe("saving", () => {
  const input = { site: "example.com", label: "Work", username: "me", password: "pw" };

  test("a new login creates the secret and the row in one call and returns only its id", async () => {
    rpc.mockResolvedValue({ data: LOGIN, error: null });
    expect(await addLogin(USER, input)).toEqual({ ok: true, id: LOGIN });
    expect(rpc).toHaveBeenCalledWith("sb_save_login", expect.objectContaining({ p_id: null }));
    expect(track).toHaveBeenCalledWith("login_saved", { change: "added" }, USER);
  });

  test("a second login for the same site answers invalid", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23505", message: "duplicate" } });
    expect(await addLogin(USER, input)).toEqual({ ok: false, error: "invalid" });
    expect(track).not.toHaveBeenCalled();
  });

  test("replacing a password goes through the same function with the login's id", async () => {
    rpc.mockResolvedValue({ data: LOGIN, error: null });
    await replacePassword(USER, LOGIN, "new");
    expect(rpc).toHaveBeenCalledWith(
      "sb_save_login",
      expect.objectContaining({ p_user: USER, p_id: LOGIN, p_password: "new" }),
    );
    expect(track).toHaveBeenCalledWith("login_saved", { change: "replaced" }, USER);
  });

  test("deleting removes the login by owner and id", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await deleteLogin(USER, LOGIN);
    expect(rpc).toHaveBeenCalledWith("sb_delete_login", { p_user: USER, p_id: LOGIN });
    expect(track).toHaveBeenCalledWith("login_saved", { change: "deleted" }, USER);
  });

  test("no tracked property carries the password", async () => {
    rpc.mockResolvedValue({ data: LOGIN, error: null });
    await addLogin(USER, { ...input, password: "hunter2" });
    expect(JSON.stringify(track.mock.calls)).not.toContain("hunter2");
  });
});
