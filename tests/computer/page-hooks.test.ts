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

describe("other ways a page opens a new tab", () => {
  test("an image-map area and a link aimed by the page's base target are caught", () => {
    run(driver.hookPopups, "oparaxPopup", Date.now() + 60_000);
    expect(click('<area href="https://www.linkedin.com/in/ann" target="_blank">')).toBe(true);
    const base = dom.window.document.createElement("base");
    base.setAttribute("target", "_blank");
    dom.window.document.head.append(base);
    expect(click('<a href="https://www.linkedin.com/in/bo">x</a>')).toBe(true);
    expect(sent).toEqual(["https://www.linkedin.com/in/ann", "https://www.linkedin.com/in/bo"]);
  });

  test("a form aimed at a new tab, by its button, itself or the base, submits in the page", () => {
    run(driver.hookPopups, "oparaxPopup", Date.now() + 60_000);
    const { document } = dom.window;
    document.body.innerHTML =
      '<form id="a" action="https://www.linkedin.com/in/cy"><button id="go" formtarget="_blank">go</button></form>' +
      '<form id="b" target="_blank" action="https://www.linkedin.com/in/di"></form>' +
      '<form id="c" action="https://www.linkedin.com/in/ed"></form>';
    const form = (id: string) => document.getElementById(id) as HTMLFormElement;
    form("a").requestSubmit(document.getElementById("go") as HTMLButtonElement);
    expect(document.getElementById("go")?.hasAttribute("formtarget")).toBe(false);
    expect(form("a").getAttribute("target")).toBe("_self");
    form("b").submit();
    expect(form("b").getAttribute("target")).toBe("_self");
    const base = document.createElement("base");
    base.setAttribute("target", "_blank");
    document.head.append(base);
    form("c").requestSubmit();
    expect(form("c").getAttribute("target")).toBe("_self");
  });

  test("a form aimed at the page itself is left alone, and the hooks come off after", () => {
    run(driver.hookPopups, "oparaxPopup", Date.now() + 60_000);
    const { document } = dom.window;
    document.body.innerHTML = '<form id="f" target="_blank" action="https://example.com/s"></form>';
    const form = document.getElementById("f") as HTMLFormElement;
    run(driver.unhookPopups);
    form.submit();
    expect(form.getAttribute("target")).toBe("_blank");
  });
});
