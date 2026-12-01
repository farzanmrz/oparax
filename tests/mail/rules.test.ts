import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/mail/agentmail", () => ({}));

const { bodySchema, subjectSchema } = await import("@/lib/mail/send");
const { emailLocalSchema } = await import("@/lib/mail/inbox");

describe("subject", () => {
  test("is one line: a newline becomes a space", () => {
    expect(subjectSchema.parse("Quick question\nabout Acme")).toBe("Quick question about Acme");
    expect(subjectSchema.parse("a\r\n\r\nb")).toBe("a b");
  });

  test("holds 180 characters and refuses 181 or an empty one", () => {
    expect(subjectSchema.safeParse("x".repeat(180)).success).toBe(true);
    expect(subjectSchema.safeParse("x".repeat(181)).success).toBe(false);
    expect(subjectSchema.safeParse("  \n ").success).toBe(false);
  });
});

describe("body", () => {
  test("keeps its line breaks, with Windows line ends made plain", () => {
    expect(bodySchema.parse("Hi Jane,\r\n\r\nShort note.\r\nSam")).toBe(
      "Hi Jane,\n\nShort note.\nSam",
    );
  });

  test("holds 3500 characters and refuses 3501 or an empty one", () => {
    expect(bodySchema.safeParse("x".repeat(3500)).success).toBe(true);
    expect(bodySchema.safeParse("x".repeat(3501)).success).toBe(false);
    expect(bodySchema.safeParse("").success).toBe(false);
  });
});

describe("email name", () => {
  test("is trimmed and lowercased", () => {
    expect(emailLocalSchema.parse("  Sam.Sales-1 ")).toBe("sam.sales-1");
  });

  test("takes 3 to 40 letters, numbers, dots or hyphens, starting with a letter", () => {
    expect(emailLocalSchema.safeParse("abc").success).toBe(true);
    expect(emailLocalSchema.safeParse(`a${"b".repeat(39)}`).success).toBe(true);
    for (const bad of [
      "ab",
      `a${"b".repeat(40)}`,
      "1abc",
      ".abc",
      "sam sales",
      "sam_sales",
      "sam@x",
      "sám",
    ]) {
      expect(emailLocalSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});
