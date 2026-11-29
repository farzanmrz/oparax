import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests live under tests/ and run with `pnpm test`. They are part of the automatic check after
// every component (owner, November 29, 2026), so they must not need a network, a database or a server.
export default defineConfig({
  resolve: {
    alias: [
      // Next.js gives `server-only` a real module only inside its own build.
      {
        find: /^server-only$/,
        replacement: fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
      },
      { find: /^@\//, replacement: fileURLToPath(new URL("./", import.meta.url)) },
    ],
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
  },
});
