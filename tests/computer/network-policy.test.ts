import { isIPv4 } from "node:net";
import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const { NETWORK_POLICY } = await import("@/lib/computer/sandbox");

// Vercel answers 400 "Invalid CIDR" to any IPv6 range in a sandbox's network policy, which made
// every bot's computer fail to start. The browser's own policy in the driver covers IPv6.
describe("the address ranges a bot's computer is kept away from", () => {
  const policy = NETWORK_POLICY as { subnets: { deny: string[] } };

  test("every range is one Vercel accepts: IPv4 with a prefix length", () => {
    for (const range of policy.subnets.deny) {
      const [address, prefix] = range.split("/");
      expect(isIPv4(address), range).toBe(true);
      expect(Number(prefix), range).toBeGreaterThanOrEqual(0);
      expect(Number(prefix), range).toBeLessThanOrEqual(32);
    }
  });

  test("the private, loopback, link-local and shared ranges are all still refused", () => {
    expect(policy.subnets.deny).toEqual(
      expect.arrayContaining([
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
      ]),
    );
  });
});
