import { describe, expect, test } from "vitest";
import { type Profile, workAddress } from "@/lib/rocketreach/client";

const person = { name: "Jane Doe", company: "Acme" };
const row = (patch: Record<string, string> = {}) => ({
  email: "jane.doe@acme.com",
  type: "professional",
  smtp_valid: "valid",
  ...patch,
});
const profile = (patch: Partial<Profile> = {}): Profile => ({
  id: "42",
  status: "complete",
  name: "Jane Doe",
  current_employer: "Acme",
  current_employer_domain: "acme.com",
  linkedin_url: null,
  current_work_email: "jane.doe@acme.com",
  emails: [row()],
  ...patch,
});

describe("the one address RocketReach may give", () => {
  test("a complete profile of the same person with a valid work address at the employer passes", () => {
    expect(workAddress(profile(), person)).toBe("jane.doe@acme.com");
  });

  test("an address on a subdomain of the employer passes", () => {
    const sub = profile({ current_work_email: null, emails: [row({ email: "jane@eu.acme.com" })] });
    expect(workAddress(sub, person)).toBe("jane@eu.acme.com");
  });

  test("name and employer match whatever the spacing, case or punctuation", () => {
    expect(workAddress(profile({ name: "jane  DOE", current_employer: "ACME." }), person)).toBe(
      "jane.doe@acme.com",
    );
  });

  test.each([
    ["an incomplete profile", profile({ status: "progress" })],
    ["another person's name", profile({ name: "Janet Doe" })],
    ["another employer", profile({ current_employer: "Acme Labs" })],
    ["no employer domain", profile({ current_employer_domain: null })],
    ["a personal address", profile({ emails: [row({ type: "personal" })] })],
    ["an address not marked valid", profile({ emails: [row({ smtp_valid: "invalid" })] })],
    [
      "a shared inbox",
      profile({ current_work_email: null, emails: [row({ email: "info@acme.com" })] }),
    ],
    [
      "a free-mail address",
      profile({
        current_employer_domain: "gmail.com",
        current_work_email: null,
        emails: [row({ email: "jane.doe@gmail.com" })],
      }),
    ],
    [
      "an address at another domain",
      profile({ current_work_email: null, emails: [row({ email: "jane.doe@other.com" })] }),
    ],
    [
      "an address that is not the current work address",
      profile({ emails: [row({ email: "j.doe@acme.com" })] }),
    ],
  ])("%s gives nothing", (_name, given) => {
    expect(workAddress(given, person)).toBeNull();
  });
});
