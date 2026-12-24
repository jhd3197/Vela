// Never mount a volume or start a real wizard. Drive the packaged lock screen
// from a fresh directory with no container, then exercise its view states.
const { spawn } = require("node:child_process");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  net = require("node:net");
const assert = require("node:assert/strict");
const { chromium } = require(
  require.resolve("playwright-core", {
    paths: [path.resolve(__dirname, "../../scripts/browser-worker")],
  }),
);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vela-gate-"));
  let proc, browser;
  try {
    const exe = path.join(root, "Smoke.exe");
    fs.copyFileSync(process.env.VELA_DEVICE_TEST_EXE, exe);
    const server = net.createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    proc = spawn(exe, ["--smoke-devices"], {
      windowsHide: true,
      env: {
        ...process.env,
        VELA_SMOKE_ROOT: root,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
          "--remote-debugging-port=" + port,
      },
    });
    let page;
    for (let i = 0; i < 75 && !page; i++) {
      if (proc.exitCode != null) throw Error("Startup failed " + proc.exitCode);
      if (!browser)
        try {
          browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {
            timeout: 600,
          });
        } catch {}
      page = browser
        ?.contexts()[0]
        .pages()
        .find((p) => p.url().endsWith("/vault.html"));
      if (!page) await wait(250);
    }
    assert(page);
    page.setDefaultTimeout(8000);
    await page.getByText("Create your first vault", { exact: true }).waitFor();
    assert(
      (await page.locator("#path").textContent()).endsWith("Personal.vela"),
    );
    assert.equal(await page.locator("input").count(), 0);
    assert.equal(fs.existsSync(path.join(root, "Workspace")), false);
    assert.equal(
      await page.evaluate(async () => {
        try {
          await window.__TAURI_INTERNALS__.invoke("devices", {
            action: "list",
            value: "",
          });
          return true;
        } catch {
          return false;
        }
      }),
      false,
    );
    const shot = async (name) =>
      process.env.VELA_TEST_SHOTS &&
      page.screenshot({
        path: path.join(process.env.VELA_TEST_SHOTS, name + ".png"),
      });
    await shot("setup");
    await page.evaluate(() =>
      render({ provider: true, exists: true, size: 68719476736 }),
    );
    await page.getByText("Unlock with VeraCrypt", { exact: true }).waitFor();
    await shot("preview");
    await page.setViewportSize({ width: 410, height: 450 });
    await page.evaluate(() =>
      render({ provider: true, exists: true, retry: true }),
    );
    await page.getByText("Retry lock", { exact: true }).waitFor();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.evaluate(() =>
      render({ provider: true, exists: true, locked: true }),
    );
    await page.getByText("Your vault is closed", { exact: true }).waitFor();
    console.log(
      "PASS packaged gate, unavailable storage, private command boundary and simulated open / retry / closed screens",
    );
  } finally {
    if (browser) await browser.close();
    if (proc && proc.exitCode === null) proc.kill();
    await wait(1000);
    fs.rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 500,
    });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
