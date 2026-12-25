// Driven by managed_test.py with disposable device URLs. Each browser
// context represents the separate WebView profile that Desktop gives a device.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { chromium } = require(
  require.resolve("playwright-core", {
    paths: [path.resolve(__dirname, "../../scripts/browser-worker")],
  }),
);

function deviceUrl(value) {
  assert.match(value, /^http:\/\/127\.0\.0\.1:\d{4,5}$/);
  return value;
}

async function openApp(browser, base) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.addInitScript(() =>
    localStorage.setItem("vela.welcome.v1", "done"),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(base + "/app/fixture-notes");
  await page
    .frameLocator("iframe.appview-frame")
    .getByRole("heading", { name: "Fixture app" })
    .waitFor();
  const origin = "http://fixture-notes.apps.localhost:" + new URL(base).port;
  const frame = page.frames().find((f) => new URL(f.url()).origin === origin);
  assert.ok(frame, "the managed app must use its device's current port");
  const status = await frame.evaluate(async () => {
    const login = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: "tester", password: "fixture-pw" }),
    });
    return login.status;
  });
  assert.equal(status, 200);
  return { frame, context };
}

async function write({ frame }, text) {
  const codes = await frame.evaluate(async (body) => {
    const note = await fetch("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });
    const doc = await fetch("/api/files", {
      method: "POST",
      headers: { "X-Filename": "test.txt" },
      body,
    });
    return [note.status, doc.status];
  }, text);
  assert.deepEqual(codes, [201, 201]);
}

async function check({ frame }, notes, file) {
  const result = await frame.evaluate(async () => {
    const me = await fetch("/api/me").then((r) => r.json());
    const data = await fetch("/api/notes").then((r) => r.json());
    return {
      user: me.user,
      notes: data.notes.map((row) => row.body),
      file: await fetch("/api/files/test.txt").then((r) => r.text()),
    };
  });
  assert.deepEqual(result, { user: "tester", notes, file });
}

async function snapshot(base, suffix, body) {
  const response = await fetch(base + "/api/session", {
    headers: { "X-Vela-Bootstrap": "1" },
  });
  assert.equal(response.status, 200);
  const { token } = await response.json();
  const result = await fetch(
    base + "/api/managed/fixture-notes/snapshots" + suffix,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  assert.equal(result.status, 200);
  return result.json();
}

async function exercise(browser, studio, travel) {
  let home = await openApp(browser, studio);
  const peer = await openApp(browser, travel);
  await write(home, "Studio");
  await write(peer, "Travel");
  await check(home, ["Studio"], "Studio");
  await check(peer, ["Travel"], "Travel");

  // A managed snapshot stops the app and ends its login. Reopen only Studio.
  await home.context.close();
  const copy = await snapshot(studio, "", { note: "Studio original" });
  assert.ok(copy.id);
  home = await openApp(browser, studio);
  await write(home, "Later");
  await check(home, ["Studio", "Later"], "Later");
  await home.context.close();
  const result = await snapshot(studio, "/" + copy.id + "/restore", {});
  assert.ok(result.safety);
  home = await openApp(browser, studio);
  await check(home, ["Studio"], "Studio");
  await check(peer, ["Travel"], "Travel");
  await home.context.close();

  const input = createInterface({ input: process.stdin });
  const next = once(input, "line");
  console.log("restart");
  const [reopened] = await next;
  input.close();
  home = await openApp(browser, deviceUrl(reopened));
  await check(home, ["Studio"], "Studio");
  await check(peer, ["Travel"], "Travel");
}

async function main() {
  const browser = await chromium.launch({
    channel: process.env.VELA_BROWSER_CHANNEL || "chrome",
    headless: true,
  });
  try {
    await exercise(
      browser,
      deviceUrl(process.argv[2]),
      deviceUrl(process.argv[3]),
    );
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
