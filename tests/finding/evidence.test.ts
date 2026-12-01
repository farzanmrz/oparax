import { describe, expect, test } from "vitest";
import { checkEvidence, identityOf } from "@/lib/research/evidence";

const jane = { name: "Jane Doe", role: "CEO", company: "Acme" };

describe("the evidence check", () => {
  test("a quote on the page naming the person beside the role passes", () => {
    const page = "Our team\nJane Doe, CEO of Acme, leads the company.\nBob Smith is the CTO.";
    expect(checkEvidence(page, { ...jane, quote: "Jane Doe, CEO of Acme" })).toEqual({
      ok: true,
      quote: "Jane Doe, CEO of Acme",
      email: null,
    });
  });

  test("whitespace and letter case in the quote do not matter", () => {
    const page = "Jane   Doe,\nCEO of Acme";
    expect(checkEvidence(page, { ...jane, quote: "jane doe, ceo of acme" }).ok).toBe(true);
  });

  test("a quote that is not on the page fails", () => {
    const page = "Jane Doe, CEO of Acme.";
    expect(checkEvidence(page, { ...jane, quote: "Jane Doe, President of Acme" })).toEqual({
      ok: false,
      reason: "quote_not_on_page",
    });
  });

  test("a one-word name fails", () => {
    const page = "Jane, CEO of Acme.";
    expect(checkEvidence(page, { ...jane, name: "Jane", quote: "Jane, CEO of Acme" })).toEqual({
      ok: false,
      reason: "name_role_apart",
    });
  });

  test("a former role fails", () => {
    const page = "Jane Doe, former CEO of Acme, now advises startups.";
    expect(checkEvidence(page, { ...jane, quote: "Jane Doe, former CEO of Acme" })).toEqual({
      ok: false,
      reason: "name_role_apart",
    });
  });

  test("a quote trimmed past the word former still fails", () => {
    const page = "News\nFormer CEO Jane Doe of Acme spoke at the event.";
    expect(checkEvidence(page, { ...jane, quote: "CEO Jane Doe of Acme" })).toEqual({
      ok: false,
      reason: "name_role_apart",
    });
  });

  test("a current role after an unrelated earlier sentence still passes", () => {
    const page = "Our former office closed in 2020. CEO Jane Doe of Acme now leads from Lisbon.";
    expect(checkEvidence(page, { ...jane, quote: "CEO Jane Doe of Acme" }).ok).toBe(true);
  });

  test("a former role on the line above a quote spread over two lines fails", () => {
    const page = "Our story\nFormer CEO Jane Doe\nof Acme";
    expect(checkEvidence(page, { ...jane, quote: "CEO Jane Doe of Acme" })).toEqual({
      ok: false,
      reason: "name_role_apart",
    });
  });

  test("a name line followed by a role line still passes", () => {
    const page = "Our team\nJane Doe\nCEO of Acme";
    expect(checkEvidence(page, { ...jane, quote: "Jane Doe CEO of Acme" }).ok).toBe(true);
  });

  test("a neighbour holding the role is not this person", () => {
    const page = "Jane Doe and Bob Smith, CTO of Acme, spoke at the event.";
    expect(
      checkEvidence(page, { ...jane, role: "CTO", quote: "Jane Doe and Bob Smith, CTO of Acme" }),
    ).toEqual({ ok: false, reason: "name_role_apart" });
  });

  test("a name and a role in different sentences are apart", () => {
    const page = "Jane Doe joined in 2020. CEO of Acme is a demanding job.";
    expect(checkEvidence(page, { ...jane, quote: "Jane Doe joined in 2020. CEO of Acme" })).toEqual(
      { ok: false, reason: "name_role_apart" },
    );
  });

  test("an employer absent from the page fails", () => {
    const page = "Jane Doe is the CEO.";
    expect(checkEvidence(page, { ...jane, quote: "Jane Doe is the CEO" })).toEqual({
      ok: false,
      reason: "employer_not_on_page",
    });
  });

  test("the employer may sit elsewhere on the page", () => {
    const page = "About Acme\nJane Doe is the CEO.";
    expect(checkEvidence(page, { ...jane, quote: "Jane Doe is the CEO" }).ok).toBe(true);
  });
});

describe("an address beside the person", () => {
  const quote = "Jane Doe, CEO of Acme";

  test("is kept when it sits close to the name and holds the surname", () => {
    const page = "Jane Doe, CEO of Acme. Contact: Jane.Doe@acme.com";
    expect(checkEvidence(page, { ...jane, quote, email: "jane.doe@acme.com" })).toEqual({
      ok: true,
      quote,
      email: "jane.doe@acme.com",
    });
  });

  test("is dropped when it sits more than 120 characters away, and the card still passes", () => {
    const page = `Jane Doe, CEO of Acme. ${"x ".repeat(70)}jane.doe@acme.com`;
    expect(checkEvidence(page, { ...jane, quote, email: "jane.doe@acme.com" })).toEqual({
      ok: true,
      quote,
      email: null,
    });
  });

  test("is dropped when it does not hold the surname", () => {
    const page = "Jane Doe, CEO of Acme. Contact: jane@acme.com";
    expect(checkEvidence(page, { ...jane, quote, email: "jane@acme.com" })).toMatchObject({
      ok: true,
      email: null,
    });
  });

  test("is dropped when another person stands between them", () => {
    const page = "Jane Doe, CEO of Acme. Editor Mark Twain: doe.press@acme.com";
    expect(checkEvidence(page, { ...jane, quote, email: "doe.press@acme.com" })).toMatchObject({
      ok: true,
      email: null,
    });
  });

  test("is dropped when it sits in another passage of the page", () => {
    const page = "Jane Doe, CEO of Acme.\n\nPress office: jane.doe@acme.com";
    expect(checkEvidence(page, { ...jane, quote, email: "jane.doe@acme.com" })).toMatchObject({
      ok: true,
      email: null,
    });
  });

  test("is dropped when the page does not print it", () => {
    const page = "Jane Doe, CEO of Acme.";
    expect(checkEvidence(page, { ...jane, quote, email: "jane.doe@acme.com" })).toMatchObject({
      ok: true,
      email: null,
    });
  });
});

describe("one person per employer", () => {
  test("the identity folds case, accents and an ampersand", () => {
    expect(identityOf("Jane Doe", "Acme & Co")).toBe("acme and co/jane doe");
    expect(identityOf("  JÁNE   doe ", "ACME and co.")).toBe("acme and co/jane doe");
  });
});
