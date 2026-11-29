import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, Script } from "node:vm";
import { JSDOM, VirtualConsole } from "jsdom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { DRIVER_CJS } from "@/lib/computer/runtime/driver";

// The driver runs as it would in the computer (a CommonJS module with Node's own modules); its
// page hooks then run inside a simulated page, as puppeteer would send them.
type Hook = (hook: string, until: number) => void;
const real = createRequire(import.meta.url);
function loadDriver() {
  const home = mkdtempSync(join(tmpdir(), "oparax-driver-"));
  const module = { exports: {} as { hookPopups: Hook; unhookPopups: () => void } };
  const require = (name: string) =>
    name === "node:os" ? { ...real("node:os"), homedir: () => home } : real(name);
  new Script(DRIVER_CJS).runInContext(
    createContext({ require, module, process, Buffer, setTimeout, clearTimeout, URL, console }),
  );
  return module.exports;
}
const driver = loadDriver();

let dom: JSDOM;
let sent: string[];
let originalOpen: ReturnType<typeof vi.fn>;

function run(fn: (...args: never[]) => unknown, ...args: unknown[]) {
  dom.window.eval(`(${fn.toString()})(...${JSON.stringify(args)})`);
}
function click(html: string): boolean {
  const holder = dom.window.document.createElement("div");
  holder.innerHTML = html;
  dom.window.document.body.append(holder);
  const event = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true });
  (holder.firstElementChild as Element).dispatchEvent(event);
  holder.remove();
  return event.defaultPrevented;
}

beforeEach(() => {
  dom = new JSDOM("<!doctype html><body></body>", {
    url: "https://example.com/start",
    runScripts: "outside-only",
    virtualConsole: new VirtualConsole(),
  });
  sent = [];
  originalOpen = vi.fn(() => null);
  Object.assign(dom.window, { open: originalOpen, oparaxPopup: (url: string) => sent.push(url) });
});

describe("the popup hooks of one command", () => {
  test("while the command runs, window.open and new-tab links open nothing and are reported", () => {
    run(driver.hookPopups, "oparaxPopup", Date.now() + 60_000);
    expect(dom.window.open("/in/jane")).toBeNull();
    expect(click('<a href="https://www.linkedin.com/in/joe" target="_blank">x</a>')).toBe(true);
    expect(sent).toEqual(["https://example.com/in/jane", "https://www.linkedin.com/in/joe"]);
    expect(originalOpen).not.toHaveBeenCalled();
  });

  test("after the command they are removed, so the owner's own popups and new tabs work", () => {
    run(driver.hookPopups, "oparaxPopup", Date.now() + 60_000);
    run(driver.unhookPopups);
    expect(dom.window.open).toBe(originalOpen);
    expect("__oparaxPopups" in dom.window).toBe(false);
    expect(click('<a href="https://example.com/next" target="_blank">x</a>')).toBe(false);
    expect(sent).toEqual([]);
  });

  test("past their deadline (a killed command) they pass everything through", () => {
    run(driver.hookPopups, "oparaxPopup", Date.now() - 1);
    dom.window.open("https://example.com/help");
    expect(originalOpen).toHaveBeenCalledWith("https://example.com/help");
    expect(click('<a href="https://example.com/next" target="_blank">x</a>')).toBe(false);
    expect(sent).toEqual([]);
  });

  test("a leftover from a killed command is replaced by the next command's hooks", () => {
    run(driver.hookPopups, "oparaxPopup", Date.now() - 1);
    run(driver.hookPopups, "oparaxPopup", Date.now() + 60_000);
    expect(click('<a href="https://example.com/next" target="_blank">x</a>')).toBe(true);
    run(driver.unhookPopups);
    expect(dom.window.open).toBe(originalOpen);
  });
});
