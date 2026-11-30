import { describe, expect, test } from "vitest";
import { loadDriver } from "../fakes/driver";

const { driver } = loadDriver();
const onSite = (url: string) => url.startsWith("https://www.linkedin.com/");

/** A page and a password field whose focus and address follow a script, key by key. */
function fakeSignIn(options: { blurAfter?: number; leaveAfter?: number } = {}) {
  const typed: string[] = [];
  const at = () => typed.length;
  const page = {
    url: () =>
      options.leaveAfter !== undefined && at() >= options.leaveAfter
        ? "https://evil.example/"
        : "https://www.linkedin.com/login",
    keyboard: { type: async (key: string) => void typed.push(key) },
  };
  let calls = 0;
  const field = {
    // The first call clears and focuses the field; each later one asks whether it still has focus.
    evaluate: async () => {
      calls += 1;
      if (calls === 1) return undefined;
      const focused = options.blurAfter === undefined || at() < options.blurAfter;
      return focused ? "https://www.linkedin.com/login" : null;
    },
  };
  return { page, field, typed };
}

describe("typing a saved password", () => {
  test("with focus kept on the site, every key is typed", async () => {
    const { page, field, typed } = fakeSignIn();
    expect(await driver.typeInto(page, field, "s3cret", () => false, onSite)).toBe(true);
    expect(typed.join("")).toBe("s3cret");
  });

  test("when the page moves focus mid-typing, typing stops at once", async () => {
    const { page, field, typed } = fakeSignIn({ blurAfter: 2 });
    expect(await driver.typeInto(page, field, "s3cret", () => false, onSite)).toBe(false);
    expect(typed.join("")).toBe("s3");
  });

  test("when the page leaves the login's site, typing stops at once", async () => {
    const { page, field, typed } = fakeSignIn({ leaveAfter: 3 });
    expect(await driver.typeInto(page, field, "s3cret", () => false, onSite)).toBe(false);
    expect(typed.join("")).toBe("s3c");
  });
});
