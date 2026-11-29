import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, Script } from "node:vm";
import { DRIVER_CJS } from "@/lib/computer/runtime/driver";

// The computer's browser driver loaded as it runs there (a CommonJS module with Node's own
// modules), with its state folder in a fresh temporary home. Puppeteer is never loaded.
type Hook = (hook: string, until: number) => void;
export type Driver = {
  hookPopups: Hook;
  unhookPopups: () => void;
  typeInto: (
    page: unknown,
    field: unknown,
    text: string,
    cancelled: () => boolean,
    onSite: (url: string) => boolean,
  ) => Promise<boolean>;
  enterTarget: (
    el: unknown,
    focused?: boolean,
  ) => { here: string; to: string; action: string } | null;
  submitsToSite: (field: unknown, onSite: (url: string) => boolean) => Promise<boolean>;
  pressEnter: (page: unknown, field: unknown, onSite: (url: string) => boolean) => Promise<boolean>;
  signInSteps: (
    page: unknown,
    input: { site: string; username: string; password: string },
    cancelled: () => boolean,
  ) => Promise<string>;
  blockLeaks: (
    page: unknown,
    password: string,
  ) => Promise<{ state: { leaked: boolean }; release: () => Promise<void> }>;
  tryLock: () => boolean;
  releaseLock: () => void;
};

const real = createRequire(import.meta.url);

export function loadDriver(home = mkdtempSync(join(tmpdir(), "oparax-driver-"))) {
  const module = { exports: {} as Driver };
  const require = (name: string) =>
    name === "node:os" ? { ...real("node:os"), homedir: () => home } : real(name);
  new Script(DRIVER_CJS).runInContext(
    createContext({
      require,
      module,
      process,
      Buffer,
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams,
      console,
    }),
  );
  return { driver: module.exports, home };
}
