import { withBotId } from "botid/next/config";
import { withEve } from "eve/next";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Tree-shake barrel-file icon/Radix packages so only the imported symbols ship.
  experimental: {
    optimizePackageImports: ["radix-ui"],
  },
  // The bot's computer runs on Vercel Sandbox; origin/main:next.config.mjs transpiles the SDK and
  // the two packages it ships untranspiled, and runs that way in production.
  transpilePackages: ["@vercel/sandbox", "@vercel/drives", "@workflow/serde"],
  outputFileTracingIncludes: {
    "/opengraph-image": ["./assets/fonts/*.ttf"],
  },
};

// withEve serves the agent in agent/ under /eve/v1/ on this same origin, beside the pages.
export default withEve(withBotId(nextConfig));
