import { COMMAND_SECONDS, FILL_SECONDS } from "@/lib/limits";

// The browser driver inside the bot's computer, attached to Chrome's local debugging port with
// puppeteer-core. The server runs one command per process (`node driver.cjs '<json>'`, the answer
// is one JSON line on stdout); the proxy loads it as a module for the screen picture and the
// sign-in fill. It never returns cookies, storage or a password field's value, and runs no
// script the model supplies: every page script below is fixed text.
// The text is a TypeScript template, so the script spells no "$" followed by "{" of its own.

export const DRIVER_CJS = String.raw`'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const dns = require('node:dns').promises;

const stateDir = path.join(os.homedir(), '.oparax');
const controlPath = path.join(stateDir, 'owner-control');
const lockPath = path.join(stateDir, 'driver.lock');
const approvedPath = path.join(stateDir, 'approved.json');
const FILL_MS = ${FILL_SECONDS} * 1000;
const COMMAND_MS = ${COMMAND_SECONDS} * 1000;
const PAGE_CHARS = 40000;
const LOCK_WAIT_MS = 10000;
const KEYS = new Set(['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let browserPromise = null;
function browser() {
  if (!browserPromise) {
    const current = (async () => {
      const { connect } = await import('puppeteer-core');
      const b = await connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
      b.on('disconnected', () => { if (browserPromise === current) browserPromise = null; });
      return b;
    })().catch((error) => { if (browserPromise === current) browserPromise = null; throw error; });
    browserPromise = current;
  }
  return browserPromise;
}
// Cuts the connection so every browser call in flight fails at once; the next browser() connects
// again. Not awaited: a stuck browser may never answer the disconnect either.
function dropBrowser() {
  const old = browserPromise;
  browserPromise = null;
  if (old) old.then((b) => b.disconnect()).catch(() => {});
}

async function activePage(b) {
  const pages = (await b.pages()).filter((p) => !p.url().startsWith('devtools://'));
  for (const p of pages.slice().reverse()) {
    try { if (await p.evaluate(() => document.visibilityState === 'visible')) return p; } catch {}
  }
  return pages.length ? pages[pages.length - 1] : b.newPage();
}

const ownerHolds = () => fs.existsSync(controlPath);

// One driver command or fill at a time, across the proxy and every command process.
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
// This holder's own entry in the lock, so it never removes a lock a later holder took (the proxy
// can hold it twice in one process, so the entry carries an id).
let heldLock = null;
function lockOwner() {
  try { return fs.readFileSync(path.join(lockPath, 'owner'), 'utf8'); } catch { return null; }
}
function tryLock() {
  try {
    fs.mkdirSync(lockPath, { mode: 0o700 });
  } catch {
    const seen = lockOwner();
    let holder = null;
    try { holder = JSON.parse(seen); } catch {}
    if (holder ? alive(holder.pid) && Date.now() - holder.at < FILL_MS + 30000 : Date.now() - fs.statSync(lockPath).mtimeMs < 5000) return false;
    // A holder that died or overstayed the longest command leaves its lock behind; one that
    // changed while this was checked is a new holder and keeps it.
    if (lockOwner() !== seen) return false;
    fs.rmSync(lockPath, { recursive: true, force: true });
    try { fs.mkdirSync(lockPath, { mode: 0o700 }); } catch { return false; }
  }
  heldLock = JSON.stringify({ pid: process.pid, at: Date.now(), id: crypto.randomUUID() });
  fs.writeFileSync(path.join(lockPath, 'owner'), heldLock);
  return true;
}
async function takeLock(waitMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try { if (tryLock()) return true; } catch {}
    if (Date.now() >= deadline) return false;
    await sleep(200);
  }
}
function releaseLock() {
  if (heldLock !== null && lockOwner() === heldLock) fs.rmSync(lockPath, { recursive: true, force: true });
  heldLock = null;
}

function privateV4(address) {
  const p = address.split('.').map(Number);
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
    (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}
function privateAddress(address) {
  if (net.isIPv4(address)) return privateV4(address);
  const v = address.toLowerCase();
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  return v === '::' || v === '::1' || v.startsWith('::ffff:') || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
}
async function publicHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || /\.(localhost|local|internal)$/.test(host)) return false;
  if (net.isIP(host)) return !privateAddress(host);
  try {
    const all = await dns.lookup(host, { all: true });
    return all.length > 0 && all.every((record) => !privateAddress(record.address));
  } catch {
    return false;
  }
}

// A LinkedIn profile or Sales Navigator lead, by the normalized name in its address, so the same
// person's canonical address matches the one that was approved.
function profileKey(raw) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null;
  const parts = url.pathname.split('/').filter(Boolean).map((part) => {
    try { return decodeURIComponent(part).toLowerCase(); } catch { return part.toLowerCase(); }
  });
  if (parts[0] === 'in' && parts[1]) return 'in:' + parts[1];
  if (parts[0] === 'sales' && (parts[1] === 'lead' || parts[1] === 'people') && parts[2]) return 'lead:' + parts[2].split(',')[0];
  return null;
}

// Profiles the server approved today stay open across commands, so reading an approved profile
// after opening it is not a new visit.
const today = () => new Date().toISOString().slice(0, 10);
function approvedToday() {
  try {
    const data = JSON.parse(fs.readFileSync(approvedPath, 'utf8'));
    if (data.day === today() && Array.isArray(data.keys)) return new Set(data.keys.filter((key) => typeof key === 'string'));
  } catch {}
  return new Set();
}
function remember(keys) {
  const set = approvedToday();
  for (const key of keys) if (typeof key === 'string' && /^(in|lead):[^\s]{1,200}$/.test(key)) set.add(key);
  fs.writeFileSync(approvedPath + '.tmp', JSON.stringify({ day: today(), keys: Array.from(set) }), { mode: 0o600 });
  fs.renameSync(approvedPath + '.tmp', approvedPath);
}

// The navigation policy: https on the default port, a public host, and a profile only when approved.
async function verdict(raw, approved) {
  if (raw === 'about:blank') return null;
  let url;
  try { url = new URL(raw); } catch { return { error: 'failed', url: raw }; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !(await publicHost(url.hostname))) {
    return { error: 'failed', url: raw };
  }
  const key = profileKey(raw);
  if (key && !approved.has(key)) return { error: 'profile_needed', url: raw, profile: key };
  return null;
}

async function guard(page, approved) {
  const state = { stopped: null };
  await page.setRequestInterception(true);
  const onRequest = async (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      const stop = await verdict(request.url(), approved);
      if (stop) {
        state.stopped = state.stopped || stop;
        return request.abort('blockedbyclient').catch(() => {});
      }
    }
    return request.continue().catch(() => {});
  };
  page.on('request', onRequest);
  return {
    state,
    async release() {
      page.off('request', onRequest);
      await page.setRequestInterception(false).catch(() => {});
    },
  };
}

const settle = (page) => page.waitForNetworkIdle({ idleTime: 500, timeout: 8000 }).catch(() => {});

// A tab the page opens loads before a guard can be set on it: puppeteer documents no hook ahead
// of a new tab's first request. So the page's own ways to open one (a link or area with a target,
// window.open) are caught in the page and open nothing; the driver opens each address itself in a
// tab guarded before it loads. A form aimed at a new tab is kept in the page instead, where the
// main page's guard checks it. An address the hook cannot report opens nothing. The hooks are
// removed after each command so the owner's own popups work, and pass everything through after
// their deadline in case the command's process was killed before it removed them.
const POPUP_HOOK = 'oparaxPopup';
const MAX_POPUPS = 3;
function hookPopups(hook, until) {
  const old = window.__oparaxPopups;
  if (old && typeof old.uninstall === 'function') {
    if (old.until >= until) return;
    old.uninstall();
  }
  const live = () => Date.now() < until;
  const send = (raw) => { try { window[hook](new URL(String(raw), location.href).href); } catch {} };
  const newTab = (target) => {
    const name = (target || '').toLowerCase();
    return !!name && name !== '_self' && name !== '_top' && name !== '_parent';
  };
  const baseTarget = () => {
    const base = document.querySelector('base[target]');
    return base ? base.getAttribute('target') : '';
  };
  const flag = { until, open: window.open, submit: HTMLFormElement.prototype.submit };
  const retarget = (form, submitter) => {
    const asked = (submitter && submitter.getAttribute('formtarget')) || form.getAttribute('target') || baseTarget();
    if (!newTab(asked)) return;
    if (submitter) submitter.removeAttribute('formtarget');
    form.setAttribute('target', '_self');
  };
  flag.hookedOpen = function (url) {
    if (!live()) return flag.open.apply(window, arguments);
    if (url) send(url);
    return null;
  };
  flag.hookedSubmit = function () {
    if (live()) retarget(this, null);
    return flag.submit.apply(this, arguments);
  };
  flag.onClick = (event) => {
    if (!live()) return;
    const link = event.target && event.target.closest ? event.target.closest('a[href],area[href]') : null;
    if (!link || !newTab(link.getAttribute('target') || baseTarget())) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    send(link.href);
  };
  flag.onSubmit = (event) => {
    if (live() && event.target instanceof HTMLFormElement) retarget(event.target, event.submitter || null);
  };
  flag.uninstall = () => {
    if (window.open === flag.hookedOpen) window.open = flag.open;
    if (HTMLFormElement.prototype.submit === flag.hookedSubmit) HTMLFormElement.prototype.submit = flag.submit;
    document.removeEventListener('click', flag.onClick, true);
    document.removeEventListener('submit', flag.onSubmit, true);
    if (window.__oparaxPopups === flag) delete window.__oparaxPopups;
  };
  window.open = flag.hookedOpen;
  HTMLFormElement.prototype.submit = flag.hookedSubmit;
  document.addEventListener('click', flag.onClick, true);
  document.addEventListener('submit', flag.onSubmit, true);
  window.__oparaxPopups = flag;
}
function unhookPopups() {
  const flag = window.__oparaxPopups;
  if (flag && typeof flag.uninstall === 'function') flag.uninstall();
}
async function catchPopups(page) {
  const wanted = [];
  const until = Date.now() + COMMAND_MS;
  await page.exposeFunction(POPUP_HOOK, (url) => {
    if (typeof url === 'string' && url.length <= 2048 && wanted.length < MAX_POPUPS) wanted.push(url);
  }).catch(() => {});
  const script = await page.evaluateOnNewDocument(hookPopups, POPUP_HOOK, until).catch(() => null);
  await page.evaluate(hookPopups, POPUP_HOOK, until).catch(() => {});
  return {
    wanted,
    async uninstall() {
      if (script) await page.removeScriptToEvaluateOnNewDocument(script.identifier).catch(() => {});
      await Promise.all(page.frames().map((frame) => frame.evaluate(unhookPopups).catch(() => {})));
      await page.removeExposedFunction(POPUP_HOOK).catch(() => {});
    },
  };
}

// Opens one address the page asked for in a new tab, under the guard from its first request.
async function openPopup(b, url, approved) {
  const stop = await verdict(url, approved);
  if (stop) return stop;
  const tab = await b.newPage();
  const watch = await guard(tab, approved);
  try {
    await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await settle(tab);
  } finally {
    await watch.release();
  }
  // A stopped tab is closed, so a counted repeat runs against the page that asked for it.
  if (watch.state.stopped) await tab.close().catch(() => {});
  return watch.state.stopped;
}

async function act(page, command, approved) {
  if (command.cmd === 'open') {
    const stop = await verdict(command.url, approved);
    if (stop) return { ok: false, ...stop };
    await page.goto(command.url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await settle(page);
    return { ok: true };
  }
  if (command.cmd === 'read') {
    const content = await page.evaluate(() => ({
      title: document.title,
      text: document.body ? document.body.innerText : '',
    }));
    const text = content.text.replace(/[ \t ]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
    return { ok: true, title: content.title.slice(0, 300), text: text.slice(0, PAGE_CHARS) };
  }
  if (command.cmd === 'click') {
    const handle = await page.evaluateHandle((wanted) => {
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const target = norm(wanted);
      const visible = (el) => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const label = (el) => norm(el.innerText || el.value || el.getAttribute('aria-label') || el.title);
      const shown = Array.from(document.querySelectorAll('a,button,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],input[type=submit],input[type=button],summary,label')).filter(visible);
      return shown.find((el) => label(el) === target) || shown.find((el) => label(el).includes(target)) || null;
    }, command.text);
    const element = handle.asElement();
    if (!element) return { ok: false, error: 'failed' };
    // A link is checked before it is followed; a profile link is an open that needs approval.
    const href = await element.evaluate((el) => {
      const link = el.closest('a[href]');
      return link ? link.href : null;
    });
    if (href && /^https?:/i.test(href)) {
      const stop = await verdict(href, approved);
      if (stop) return { ok: false, ...stop };
      if (profileKey(href)) {
        await page.goto(href, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
        await settle(page);
        return { ok: true };
      }
    }
    await element.click();
    await settle(page);
    return { ok: true };
  }
  if (command.cmd === 'type') {
    const focus = await page.evaluate(() => {
      let el = document.activeElement;
      while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
      if (el && el.tagName === 'IFRAME') {
        try { el = el.contentDocument.activeElement; } catch { return 'frame'; }
      }
      return el && el.type === 'password' ? 'password' : 'ok';
    });
    // A password is typed only by the vault's fill, never by a command.
    if (focus !== 'ok') return { ok: false, error: 'failed' };
    await page.keyboard.type(command.text, { delay: 15 });
    return { ok: true };
  }
  if (command.cmd === 'press') {
    await page.keyboard.press(command.key);
    await settle(page);
    return { ok: true };
  }
  return { ok: false, error: 'failed' };
}

function valid(command) {
  if (!command || typeof command !== 'object') return false;
  if (command.approve !== undefined && !Array.isArray(command.approve)) return false;
  const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
  switch (command.cmd) {
    case 'open': return text(command.url, 2048);
    case 'read': return true;
    case 'click': return text(command.text, 300);
    case 'type': return text(command.text, 2000);
    case 'press': return KEYS.has(command.key);
    default: return false;
  }
}

async function run(command) {
  if (!valid(command)) return { ok: false, error: 'failed' };
  if (ownerHolds() || !(await takeLock(LOCK_WAIT_MS))) return { ok: false, error: 'busy' };
  try {
    if (ownerHolds()) return { ok: false, error: 'busy' };
    if (command.approve) remember(command.approve);
    const approved = approvedToday();
    const b = await browser();
    // A tab opened some other way during the command is checked the moment it appears and again
    // when the command ends, without waiting for it to load.
    const opened = [];
    const check = async (page, url) => {
      const stop = await verdict(url, approved);
      if (stop) await page.close().catch(() => {});
      return stop;
    };
    const onTarget = (target) => {
      if (target.type() !== 'page') return;
      opened.push(target.page().then(async (page) => {
        if (!page) return null;
        return { page, stop: await check(page, target.url()) };
      }).catch(() => null));
    };
    b.on('targetcreated', onTarget);
    let result;
    let stopped = null;
    let popups = { wanted: [], uninstall: async () => {} };
    try {
      const page = await activePage(b);
      await page.bringToFront().catch(() => {});
      popups = await catchPopups(page);
      const watch = await guard(page, approved);
      try {
        result = await act(page, command, approved);
      } finally {
        stopped = watch.state.stopped;
        await watch.release();
        await popups.uninstall();
      }
    } finally {
      b.off('targetcreated', onTarget);
    }
    for (const url of popups.wanted) stopped = stopped || (await openPopup(b, url, approved));
    for (const tab of await Promise.all(opened)) {
      if (!tab) continue;
      const stop = tab.stop || (tab.page.isClosed() ? null : await check(tab.page, tab.page.url()));
      stopped = stopped || stop;
    }
    // LinkedIn changes pages without a navigation: an unapproved profile now showing is undone.
    const current = await activePage(b);
    const key = profileKey(current.url());
    if (key && !approved.has(key)) {
      const url = current.url();
      await current.goBack({ timeout: 8000 }).catch(() => null);
      if (profileKey(current.url()) === key) await current.goto('about:blank').catch(() => {});
      return { ok: false, error: 'profile_needed', url, profile: key };
    }
    if (result.ok && stopped) return { ok: false, ...stopped };
    return { ...result, url: current.url() };
  } catch {
    return { ok: false, error: 'failed' };
  } finally {
    releaseLock();
  }
}

let filling = false;

/** One JPEG of the screen the bot is working on; none while a sign-in is being typed. */
async function shot() {
  if (filling) return null;
  const page = await activePage(await browser());
  return Buffer.from(await page.screenshot({ type: 'jpeg', quality: 60, optimizeForSpeed: true }));
}

const USERNAME = 'input[type=email],input[autocomplete=username],input[name*=user i],input[name*=email i],input[name*=login i],input[id*=user i],input[id*=email i]';

async function findField(page, onSite, selector) {
  for (const frame of page.frames()) {
    if (frame !== page.mainFrame() && !onSite(frame.url())) continue;
    const handle = await frame.evaluateHandle((wanted) => {
      return Array.from(document.querySelectorAll(wanted)).find((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && !el.disabled;
      }) || null;
    }, selector).catch(() => null);
    const element = handle && handle.asElement();
    if (element) return element;
  }
  return null;
}

// Where Enter in this field would send the form, read in the page: the form's default button (the
// first submit button in tree order whose form is this one, image buttons and ones linked to it by
// form= included) sends to its own formaction when it sets one, otherwise to the form's action; a
// field outside a form stays on the page. The form's own action comes back too (action), because a
// page script that submits without the button sends there. Null while the field does not hold
// focus, unless the caller asks where the form sends regardless of focus (focused = false). Runs in
// the page, so it stays self-contained.
function enterTarget(el, focused = true) {
  const here = el.ownerDocument.location.href;
  if (focused && el.getRootNode().activeElement !== el) return null;
  const form = el.form;
  if (!form) return { here, to: here, action: here };
  const button = Array.from(form.getRootNode().querySelectorAll('button,input')).find((b) => b.form === form && ((b.tagName === 'BUTTON' && b.type === 'submit') || (b.tagName === 'INPUT' && (b.type === 'submit' || b.type === 'image'))));
  // The button's formaction resolved as the browser's formAction property does it.
  const own = button && button.getAttribute('formaction');
  return { here, to: own ? new URL(own, el.ownerDocument.baseURI).href : form.action, action: form.action };
}

// Before anything is typed: the field's form sends to the site both by its own action and through
// its default button; either one off the site refuses the sign-in.
async function submitsToSite(field, onSite) {
  const target = await field.evaluate(enterTarget, false).catch(() => null);
  return Boolean(target) && onSite(target.action) && onSite(target.to);
}

// Enter goes only to a focused field on the login's site whose form sends to that site.
async function pressEnter(page, field, onSite) {
  const target = await field.evaluate(enterTarget).catch(() => null);
  if (!target || !onSite(target.here) || !onSite(target.to) || !onSite(page.url())) return false;
  await field.press('Enter');
  return true;
}

// The password as it would appear in an address: as typed, percent-encoded and form-encoded.
function passwordForms(password) {
  if (!password) return [];
  const encoded = encodeURIComponent(password);
  return Array.from(new Set([password, encoded, encoded.replace(/%20/g, '+'), new URLSearchParams({ p: password }).toString().slice(2)]));
}

// For a whole sign-in, a navigation in any frame whose address carries the password is stopped
// before it is sent, so the password never reaches another site, the page's address or history.
async function blockLeaks(page, password) {
  const forms = passwordForms(password);
  const state = { leaked: false };
  await page.setRequestInterception(true);
  const onRequest = (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (request.isNavigationRequest() && forms.some((form) => request.url().includes(form))) {
      state.leaked = true;
      return request.abort('blockedbyclient').catch(() => {});
    }
    return request.continue().catch(() => {});
  };
  page.on('request', onRequest);
  return {
    state,
    async release() {
      page.off('request', onRequest);
      await page.setRequestInterception(false).catch(() => {});
    },
  };
}

// Types one key at a time so a timed-out fill stops between keys instead of finishing the text.
// Keys go to whatever holds focus, so before each one the field must still be focused in its own
// frame, on the login's site; a page that moved the cursor gets no further key.
async function typeInto(page, field, text, cancelled, onSite) {
  await field.evaluate((el) => { el.value = ''; el.focus(); });
  for (const key of text) {
    if (cancelled() || !onSite(page.url())) return false;
    const here = await field.evaluate((el) => (el.getRootNode().activeElement === el ? location.href : null)).catch(() => null);
    if (!here || !onSite(here)) return false;
    await page.keyboard.type(key);
    await sleep(20);
  }
  return !cancelled();
}

async function signIn(input, cancelled) {
  const page = await activePage(await browser());
  const watch = await blockLeaks(page, input.password);
  try {
    const result = await signInSteps(page, input, cancelled);
    return watch.state.leaked ? 'failed' : result;
  } finally {
    await watch.release();
  }
}

async function signInSteps(page, input, cancelled) {
  const onSite = (raw) => {
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase();
      return url.protocol === 'https:' && (host === input.site || host.endsWith('.' + input.site));
    } catch {
      return false;
    }
  };
  if (!onSite(page.url())) return 'wrong_site';
  let password = await findField(page, onSite, 'input[type=password]');
  if (!password) {
    // A two-step sign-in asks for the username first and the password on the next page.
    const user = await findField(page, onSite, USERNAME);
    if (!user) return 'failed';
    if (!(await submitsToSite(user, onSite)) || !onSite(page.url())) return 'wrong_site';
    if (cancelled() || !(await typeInto(page, user, input.username, cancelled, onSite))) return 'failed';
    if (cancelled() || !(await pressEnter(page, user, onSite))) return 'failed';
    for (let i = 0; i < 20 && !password && !cancelled(); i++) {
      await sleep(500);
      password = await findField(page, onSite, 'input[type=password]');
    }
    if (!password) return 'needs_owner';
  } else {
    const user = await password.evaluateHandle((el) => {
      const scope = el.form || document;
      const fields = Array.from(scope.querySelectorAll('input')).filter((i) => ['text', 'email', 'tel', ''].includes(i.type) && i.getBoundingClientRect().width > 0);
      const before = fields.filter((i) => i.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      return before[before.length - 1] || null;
    });
    const field = user.asElement();
    if (field) {
      if (!(await submitsToSite(field, onSite)) || !onSite(page.url())) return 'wrong_site';
      if (cancelled() || !(await typeInto(page, field, input.username, cancelled, onSite))) return 'failed';
    }
  }
  // Checked again at the moment of typing: the page may have moved since it was found.
  if (!(await submitsToSite(password, onSite)) || !onSite(page.url())) return 'wrong_site';
  if (cancelled() || !(await typeInto(page, password, input.password, cancelled, onSite))) return 'failed';
  if (cancelled() || !(await pressEnter(page, password, onSite))) return 'failed';
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 15000 }).catch(() => {});
  const challenge = await page.evaluate(() => {
    const field = document.querySelector('input[autocomplete=one-time-code],input[name*=code i],input[name*=otp i],input[name*=pin i],iframe[src*=captcha],iframe[title*=challenge i]');
    if (field) return true;
    const text = document.body ? document.body.innerText.slice(0, 5000) : '';
    return /verification code|security check|verify (it's|its) you|enter the code|captcha|two-step|2-step/i.test(text);
  }).catch(() => false);
  if (challenge || ownerHolds()) return 'needs_owner';
  return (await findField(page, onSite, 'input[type=password]')) ? 'failed' : 'signed_in';
}

/**
 * Types a saved login into the page. The values live only in this call: nothing is written to a
 * file, an argument or a log. Every viewer is paused for its whole duration.
 */
async function fill(input, viewers) {
  if (ownerHolds()) return 'needs_owner';
  if (!(await takeLock(LOCK_WAIT_MS))) return 'failed';
  filling = true;
  viewers.pause();
  let timer;
  let stop = false;
  try {
    const work = signIn(input, () => stop).catch(() => 'failed');
    const result = await Promise.race([
      work,
      new Promise((resolve) => { timer = setTimeout(() => { stop = true; resolve('failed'); }, FILL_MS); }),
    ]);
    // After a timeout the sign-in stops at its next check, before another key or Enter; the lock
    // and the viewers wait for that, so nothing is typed while the live view is back. A browser
    // call stuck in flight would hold that wait, so the connection is cut first.
    if (stop) dropBrowser();
    await work;
    return result;
  } catch {
    return 'failed';
  } finally {
    stop = true;
    clearTimeout(timer);
    filling = false;
    viewers.resume();
    releaseLock();
  }
}

// The page hooks, the typing loop, the sign-in order and the lock are exported too, so tests run
// them against stand-ins.
module.exports = { shot, fill, hookPopups, unhookPopups, typeInto, enterTarget, submitsToSite, pressEnter, signInSteps, blockLeaks, tryLock, releaseLock };

if (require.main === module) {
  let command = null;
  try { command = JSON.parse(process.argv[2] || ''); } catch {}
  run(command).then(async (result) => {
    process.stdout.write(JSON.stringify(result));
    const b = browserPromise && (await browserPromise.catch(() => null));
    if (b) await b.disconnect().catch(() => {});
    process.exit(0);
  });
}
`;
