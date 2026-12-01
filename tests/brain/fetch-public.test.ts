import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, test, vi } from "vitest";

const request = vi.fn();
const dnsLookup = vi.fn();
vi.mock("node:https", () => ({ request: (...a: unknown[]) => request(...a) }));
vi.mock("node:dns", () => ({ lookup: (...a: unknown[]) => dnsLookup(...a) }));

const { checkedLookup, fetchPublic, isPublic, parseTarget, readable } = await import(
  "@/lib/net/fetch-public"
);

/** The next https request answers this status, these headers and this body. */
function answer(status: number, headers: Record<string, string>, body = "") {
  request.mockImplementationOnce((_url: URL, _options: unknown, callback: (r: unknown) => void) => {
    const req = Object.assign(new EventEmitter(), {
      end() {
        const response = Object.assign(new PassThrough(), { statusCode: status, headers });
        callback(response);
        response.end(body);
      },
    });
    return req;
  });
}

const PAGE = `<html><head><title>Acme team</title><script>var token="SCRIPT-TEXT"</script></head><body><p>Jane Doe is the CEO of Acme.</p><script>document.body.innerHTML="INJECTED"</script></body></html>`;

beforeEach(() => {
  request.mockReset();
  dnsLookup.mockReset();
});

describe("which addresses may be fetched", () => {
  test("https on port 443 without credentials is a target, with the fragment dropped", () => {
    expect(parseTarget("https://acme.com/team#jane")?.toString()).toBe("https://acme.com/team");
    expect(parseTarget("https://acme.com:443/")).not.toBeNull();
  });

  test.each([
    "http://acme.com/",
    "https://acme.com:8443/",
    "https://user:pass@acme.com/",
    "https://www.linkedin.com/in/jane",
    "https://uk.linkedin.com/in/jane",
    "not a url",
  ])("%s is invalid", async (url) => {
    expect(parseTarget(url)).toBeNull();
    expect(await fetchPublic(url)).toEqual({ ok: false, error: "invalid_url" });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("which network addresses are public", () => {
  test.each([
    "127.0.0.1",
    "10.0.0.5",
    "172.16.4.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "not-an-ip",
  ])("%s is blocked", (address) => {
    expect(isPublic(address)).toBe(false);
  });

  test("a public IPv6 address is allowed", () => {
    expect(isPublic("2606:4700:4700::1111")).toBe(true);
  });

  test.each(["8.8.8.8", "1.1.1.1", "93.184.215.14", "::ffff:8.8.8.8"])(
    "the public IPv4 address %s is allowed",
    (address) => {
      expect(isPublic(address)).toBe(true);
    },
  );

  test("a page at a public IPv4 address is fetched, not blocked", async () => {
    answer(200, { "content-type": "text/html" }, PAGE);
    expect(await fetchPublic("https://8.8.8.8/")).toMatchObject({ ok: true });
  });

  test.each([
    ["6to4 carrying 10.0.0.1", "2002:a00:1::1"],
    ["6to4 carrying 127.0.0.1", "2002:7f00:1::"],
    ["Teredo", "2001:0:4136:e378:8000:63bf:3fff:fdd2"],
  ])("a tunnel address (%s) is blocked", (_name, address) => {
    expect(isPublic(address)).toBe(false);
  });

  test.each([
    "https://127.0.0.1/",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/",
    "https://[::ffff:10.0.0.1]/",
  ])("a literal private address %s is refused before any connection", async (url) => {
    expect(await fetchPublic(url)).toEqual({ ok: false, error: "blocked_address" });
    expect(request).not.toHaveBeenCalled();
  });

  test("a name that resolves to a private address is refused at the connection", () => {
    dnsLookup.mockImplementation((_host, _options, done) =>
      done(null, [
        { address: "2606:4700:4700::1111", family: 6 },
        { address: "10.0.0.7", family: 4 },
      ]),
    );
    const done = vi.fn();
    checkedLookup("internal.acme.com", {}, done);
    expect(done.mock.calls[0][0]).toBeInstanceOf(Error);
  });

  test("a name that resolves only to public addresses connects to the address checked", () => {
    dnsLookup.mockImplementation((_host, _options, done) =>
      done(null, [{ address: "2606:4700:4700::1111", family: 6 }]),
    );
    const done = vi.fn();
    checkedLookup("acme.com", {}, done);
    expect(done).toHaveBeenCalledWith(null, "2606:4700:4700::1111", 6);
  });
});

describe("redirects", () => {
  test("a redirect to a private address is blocked", async () => {
    answer(302, { location: "https://10.0.0.1/admin" });
    expect(await fetchPublic("https://acme.com/")).toEqual({ ok: false, error: "blocked_address" });
    expect(request).toHaveBeenCalledTimes(1);
  });

  test("a redirect to plain http is invalid", async () => {
    answer(301, { location: "http://acme.com/" });
    expect(await fetchPublic("https://acme.com/")).toEqual({ ok: false, error: "invalid_url" });
  });

  test("4 redirects are followed and a 5th is unavailable", async () => {
    for (let i = 1; i <= 4; i++) answer(302, { location: `https://acme.com/${i}` });
    answer(200, { "content-type": "text/html" }, PAGE);
    expect(await fetchPublic("https://acme.com/")).toMatchObject({
      ok: true,
      finalUrl: "https://acme.com/4",
    });

    for (let i = 1; i <= 5; i++) answer(302, { location: `https://acme.com/${i}` });
    expect(await fetchPublic("https://acme.com/")).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("the page", () => {
  test("only HTML is read", async () => {
    answer(200, { "content-type": "application/pdf" });
    expect(await fetchPublic("https://acme.com/x.pdf")).toEqual({
      ok: false,
      error: "unsupported",
    });
  });

  test("a page over the size limit is too large", async () => {
    answer(200, { "content-type": "text/html" }, "x".repeat(200));
    expect(await fetchPublic("https://acme.com/", { maxBytes: 100 })).toEqual({
      ok: false,
      error: "too_large",
    });
  });

  test("scripts never reach the readable text", async () => {
    answer(200, { "content-type": "text/html; charset=utf-8" }, PAGE);
    const result = await fetchPublic("https://acme.com/");
    expect(result).toMatchObject({ ok: true, title: "Acme team" });
    const text = result.ok ? result.text : "";
    expect(text).toContain("Jane Doe is the CEO of Acme.");
    expect(text).not.toContain("SCRIPT-TEXT");
    expect(text).not.toContain("INJECTED");
    expect(readable(PAGE, "https://acme.com/").text).not.toContain("token");
  });
});

const MENU = `<html><body><nav><ul>
  <li><a href="#">Brands</a><ul>
    <li><a href="oaktrak.php">Oaktrak</a></li>
    <li><a href="https://shop.example.com/crick">Thomas Crick</a></li>
  </ul></li>
  <li><a href="manufacturing.php">Manufacturing</a></li>
  <li><a href="manufacturing.php#top">Manufacturing again</a></li>
  <li><a href="/">Home</a></li>
  <li><a href="mailto:hi@acme.com">Write to us</a></li>
  <li><a href="http://acme.com/plain">Not secure</a></li>
  <li><a href="empty.php"> </a></li>
</ul></nav><p>We make shoes.</p></body></html>`;

describe("the links a fetched page reports", () => {
  test("each link carries its words, its address and the menu heading it sits under", () => {
    expect(readable(MENU, "https://acme.com/").links).toEqual([
      { url: "https://acme.com/oaktrak.php", label: "Oaktrak", under: "Brands" },
      { url: "https://shop.example.com/crick", label: "Thomas Crick", under: "Brands" },
      { url: "https://acme.com/manufacturing.php", label: "Manufacturing", under: "" },
    ]);
  });

  test("the page itself, a repeat, a wordless link and an address fetch refuses are left out", () => {
    const urls = readable(MENU, "https://acme.com/").links.map((link) => link.url);
    expect(urls).not.toContain("https://acme.com/");
    expect(urls.filter((url) => url.includes("manufacturing"))).toHaveLength(1);
    expect(urls.some((url) => url.startsWith("mailto:") || url.startsWith("http:"))).toBe(false);
    expect(urls).not.toContain("https://acme.com/empty.php");
  });
});

describe("pages written loosely, the way browsers still read them", () => {
  test("a page with no html, head or body tags still gives its title and its text", () => {
    const page = readable(
      "<title>Acme team</title><h1>Our team</h1><p>Jane Doe is the CEO of Acme.</p>",
      "https://acme.com/team",
    );
    expect(page.title).toBe("Acme team");
    expect(page.text).toContain("Jane Doe is the CEO of Acme.");
  });

  test("a page with a head and no body tag gives its text", () => {
    const page = readable(
      "<html><head><title>Acme</title></head><p>We make shoes in Northampton.</p></html>",
      "https://acme.com/",
    );
    expect(page.text).toContain("We make shoes in Northampton.");
  });

  test("an empty answer reads as an empty page instead of failing", async () => {
    expect(readable("", "https://acme.com/")).toEqual({ title: "", text: "", links: [] });
    answer(200, { "content-type": "text/html" }, "");
    expect(await fetchPublic("https://acme.com/")).toMatchObject({ ok: true, text: "" });
  });

  test("an answer of plain words gives those words", () => {
    expect(readable("hello from Acme", "https://acme.com/").text).toBe("hello from Acme");
  });

  test("a link written with a capital HREF is reported", () => {
    expect(readable('<p>See <A HREF="/team">our team</A></p>', "https://acme.com/").links).toEqual([
      { url: "https://acme.com/team", label: "our team", under: "" },
    ]);
  });
});

describe("a page that declares where its links start", () => {
  test("a relative link is reported under a relative base", () => {
    const html = `<html><head><base href="/catalog/"></head><body>
      <a href="boots.html">Boots</a><a href="/">Home</a></body></html>`;
    expect(readable(html, "https://acme.com/shop/index.html").links).toEqual([
      { url: "https://acme.com/catalog/boots.html", label: "Boots", under: "" },
      { url: "https://acme.com/", label: "Home", under: "" },
    ]);
  });

  test("a link back to the page is still left out when a base is declared", () => {
    const html = `<head><base href="https://cdn.acme.com/"></head><a href="https://acme.com/team">Team</a><a href="x">X</a>`;
    expect(readable(html, "https://acme.com/team").links).toEqual([
      { url: "https://cdn.acme.com/x", label: "X", under: "" },
    ]);
  });

  test.each([
    ["a data: base", "data:text/html,hi"],
    ["a malformed base", "https://[broken/"],
  ])("with %s, relative links resolve against the page", (_name, base) => {
    const html = `<head><base href="${base}"></head><a href="boots.html">Boots</a>`;
    expect(readable(html, "https://acme.com/shop/").links).toEqual([
      { url: "https://acme.com/shop/boots.html", label: "Boots", under: "" },
    ]);
  });
});
