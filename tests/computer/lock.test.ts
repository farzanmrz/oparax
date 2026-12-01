import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadDriver } from "../fakes/driver";

// Two loaded copies of the driver stand for two command processes sharing one computer.
function twoHolders() {
  const first = loadDriver();
  mkdirSync(join(first.home, ".oparax"));
  const second = loadDriver(first.home);
  const lock = join(first.home, ".oparax", "driver.lock");
  return { a: first.driver, b: second.driver, lock };
}

describe("the one-command-at-a-time lock", () => {
  test("a live holder keeps it, and only its own release frees it", () => {
    const { a, b, lock } = twoHolders();
    expect(a.tryLock()).toBe(true);
    expect(b.tryLock()).toBe(false);
    b.releaseLock();
    expect(existsSync(lock)).toBe(true);
    a.releaseLock();
    expect(existsSync(lock)).toBe(false);
  });

  test("a holder that overstayed loses it, and its late release leaves the new holder's lock", () => {
    const { a, b, lock } = twoHolders();
    expect(a.tryLock()).toBe(true);
    const owner = join(lock, "owner");
    const stale = { ...JSON.parse(readFileSync(owner, "utf8")), at: 0 };
    writeFileSync(owner, JSON.stringify(stale));
    expect(b.tryLock()).toBe(true);
    a.releaseLock();
    expect(existsSync(lock)).toBe(true);
    b.releaseLock();
    expect(existsSync(lock)).toBe(false);
  });
});
