const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  net = require("node:net"),
  assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
// Reuse the Vela dashboard's Playwright install. Only attach to the new,
// disposable smoke-test instance created below.
const { chromium } = require(
  require.resolve("playwright-core", {
    paths: [path.resolve(__dirname, "../../scripts/browser-worker")],
  }),
);
let exe =
  process.env.VELA_DEVICE_TEST_EXE ||
  path.resolve(__dirname, "../src-tauri/target/debug/vela-desktop.exe");
const disposable = fs.mkdtempSync(path.join(os.tmpdir(), "vela-library-test-"));
const portable = process.env.VELA_PORTABLE_TEST === "1";
let root = disposable;
function stagePortable() {
  assert(process.env.VELA_DEVICE_TEST_EXE);
  const folder = path.join(disposable, "First drive");
  const from = path.dirname(exe);
  fs.mkdirSync(folder);
  root = path.join(folder, "Workspace");
  fs.mkdirSync(root);
  fs.copyFileSync(
    path.join(from, "Workspace", "FORMAT"),
    path.join(root, "FORMAT"),
  );
  fs.cpSync(path.join(from, "VelaDevice"), path.join(folder, "VelaDevice"), {
    recursive: true,
  });
  fs.copyFileSync(exe, path.join(folder, "Vela.exe"));
  exe = path.join(folder, "Vela.exe");
}
async function movePortable() {
  const target = path.join(disposable, "Otra unidad · Viaje");
  for (let retry = 0; ; retry++) {
    try {
      fs.renameSync(path.dirname(exe), target);
      break;
    } catch (error) {
      if (retry === 30) throw error;
      await wait(300);
    }
  }
  root = path.join(target, "Workspace");
  exe = path.join(target, "Vela.exe");
}
const wait = (ms) => new Promise((f) => setTimeout(f, ms));
let proc, browser, page;
async function launch() {
  const sock = net.createServer();
  await new Promise((resolve) => sock.listen(0, "127.0.0.1", resolve));
  const port = sock.address().port;
  await new Promise((res) => sock.close(res));
  const env = {
    ...process.env,
    VELA_SMOKE_ROOT: portable ? path.join(disposable, "forbidden") : root,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
  };
  delete env.WEBVIEW2_USER_DATA_FOLDER;
  if (portable) {
    env.VELA_PORT = "7700";
    env.VELA_WORK_PORT = "7801";
    env.WEBVIEW2_USER_DATA_FOLDER = path.join(disposable, "forbidden");
  }
  proc = spawn(exe, ["--smoke-devices"], { env, windowsHide: true });
  proc.stderr.on("data", (d) => console.log(d.toString().slice(-280)));
  // Allow a cold WebView2 profile to initialize on a fresh Windows host.
  const deadline = Date.now() + 60000;
  let lastError;
  while (Date.now() < deadline) {
    if (proc.exitCode != null) throw Error("app exited " + proc.exitCode);
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {
        timeout: 5000,
      });
      break;
    } catch (error) {
      lastError = error;
    }
    await wait(250);
  }
  if (!browser) {
    throw new Error("Desktop started but WebView2 did not connect within 60 seconds", {
      cause: lastError,
    });
  }
  for (let i = 0; i < 50; i++) {
    page = browser
      .contexts()[0]
      .pages()
      .find((p) => p.url().endsWith("/devices.html"));
    if (page) break;
    await wait(250);
  }
  assert(page, "no library page");
  page.on("pageerror", (e) => console.log("JS ERROR", e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.log("error", m.text().slice(0, 180));
  });
  page.setDefaultTimeout(24000);
  if (portable) {
    await page.locator("#portable strong").filter({
      hasText: /Unencrypted workspace · <?\d+(?:\.\d)? [GM]iB free of \d+(?:\.\d)? [GM]iB/,
    }).waitFor();
    assert.deepEqual(
      await page.evaluate(() =>
        [null, 0, 1, 42 * 2 ** 20].map((available) =>
          spaceStatus(available === null ? null : { available, total: 2 ** 36 }),
        ),
      ),
      ["Space unavailable", "No space left", "<1 MiB free of 64.0 GiB", "42 MiB free of 64.0 GiB"],
    );
  }
  await page.waitForTimeout(600);
  console.log("library", await page.locator("body").innerText());
  assert.equal(
    await page.locator("body").evaluate((body) => getComputedStyle(body).color),
    "rgb(246, 248, 251)",
  );
}
async function stop() {
  if (browser) await browser.close();
  if (proc && proc.exitCode === null) proc.kill();
  browser = null;
  page = null;
  await wait(1500);
}
const button = (name) => page.getByRole("button", { name, exact: true });
const click = async (name) => button(name).click();
const shot = async (name) =>
  process.env.VELA_TEST_SHOTS &&
  page.screenshot({
    path: path.join(process.env.VELA_TEST_SHOTS, name + ".png"),
  });
// Exercise each disposable server through its real Files UI. A separate
// browser context represents each device, including when one is asleep.
let client;
function directoryOf(device) {
  const parent = path.join(root, "devices");
  const directory = fs
    .readdirSync(parent)
    .map((id) => path.join(parent, id))
    .find((dir) => fs.readFileSync(path.join(dir, "name"), "utf8") === device);
  assert(directory);
  return directory;
}

async function assertStopped(device) {
  // No one should keep the device listener alive when the owning GUI dies.
  const port = Number(
    fs.readFileSync(path.join(directoryOf(device), "port"), "ascii"),
  );
  for (let n = 0; n < 60; n++) {
    const closed = await new Promise((resolve) => {
      const connection = net.createConnection({ port, host: "127.0.0.1" });
      connection.once("error", (error) =>
        resolve(error.code === "ECONNREFUSED"),
      );
      connection.once("connect", () => {
        connection.destroy();
        resolve(false);
      });
    });
    if (closed) return;
    await wait(150);
  }
  throw Error(device + " is still listening after Desktop closed");
}

async function checkFiles(device, upload) {
  const directory = directoryOf(device);
  const port = Number(fs.readFileSync(path.join(directory, "port"), "ascii"));
  assert(Number.isInteger(port) && port > 1023 && port <= 65535);
  const context = await client.newContext({
    viewport: { width: 1160, height: 760 },
    acceptDownloads: true,
  });
  try {
    const ui = await context.newPage();
    ui.setDefaultTimeout(18000);
    await ui.goto("http://127.0.0.1:" + port + "/files");
    await ui.locator(".files-share").first().waitFor();
    const file = device + ".txt";
    const contents = "Saved on " + device;
    if (upload) {
      await ui
        .getByRole("status")
        .filter({ hasText: "Nothing here yet" })
        .waitFor();
      await ui.locator("input[type=file]").setInputFiles({
        name: file,
        mimeType: "text/plain",
        buffer: Buffer.from(contents),
      });
    }
    await ui.locator(".files-row", { hasText: file }).waitFor();
    assert.deepEqual(
      await ui.locator(".files-row .files-name").allInnerTexts(),
      [file],
    );
    await ui.locator(".files-row", { hasText: file }).dblclick();
    await ui
      .locator(".files-preview-text")
      .filter({ hasText: contents })
      .waitFor();
    if (process.env.VELA_TEST_SHOTS && device === "Studio" && !upload) {
      await ui.screenshot({
        path: path.join(process.env.VELA_TEST_SHOTS, "files.png"),
      });
    }
  } finally {
    await context.close();
  }
}

async function create(name) {
  await page.getByLabel("Device name").fill(name);
  await page.getByLabel("Device name").press("Enter");
  await button("Sleep " + name).waitFor();
  await page.waitForFunction(
    () => !document.querySelector("#personal").disabled,
  );
}

async function retryFailedWake() {
  const directory = directoryOf("Studio");
  // Only touch the sleeping fixture. An unavailable lock prevents this
  // runtime from starting while the second device continues serving.
  const lock = path.join(directory, "active.lock");
  const saved = lock + ".saved";
  fs.renameSync(lock, saved);
  try {
    fs.mkdirSync(lock);
    await click("Wake and open Studio");
    await button("Try again").waitFor();
    assert(await page.locator("#message").isVisible());
    await checkFiles("Travel", false);
  } finally {
    fs.rmdirSync(lock);
    fs.renameSync(saved, lock);
  }
  await click("Try again");
  await button("Sleep Studio").waitFor();
  assert.equal(directoryOf("Studio"), directory);
  assert.equal(await page.locator("#list article").count(), 2);
  assert(await button("Try again").isHidden());
  console.log("PASS Try again wakes the original device after a failed start");
}

async function reopenWithDamagedPeer() {
  const directory = directoryOf("Travel");
  const name = path.join(directory, "name");
  const original = fs.readFileSync(name);
  const invalid = Buffer.from([0xff, 0xfe]);
  const label = "Device " + path.basename(directory).slice(0, 8);
  fs.writeFileSync(name, invalid);
  try {
    await launch();
    await button("Wake and open Studio").waitFor();
    await button("Check again " + label).waitFor();
    await click("Wake and open Studio");
    await button("Sleep Studio").waitFor();
    await checkFiles("Studio", false);
    await click("Sleep Studio");
    await button("Wake and open Studio").waitFor();
    assert.deepEqual(fs.readFileSync(name), invalid);
  } finally {
    fs.writeFileSync(name, original);
  }
  await click("Check again " + label);
  await button("Wake and open Travel").waitFor();
  assert.equal(directoryOf("Travel"), directory);
  console.log("PASS one unreadable name leaves the other device usable and recovers in place");
}
(async () => {
  try {
    if (portable) stagePortable();
    await launch();
    assert.equal(await button("Open existing server").isVisible(), !portable);
    if (portable) {
      await page.getByText("Unencrypted workspace").waitFor();
      assert(!fs.existsSync(path.join(disposable, "forbidden")));
      assert.equal(
        await page.evaluate(async () => {
          try {
            await window.__TAURI_INTERNALS__.invoke("devices", {
              action: "personal",
              value: "",
            });
            return true;
          } catch {
            return false;
          }
        }),
        false,
      );
    }
    await shot("empty");
    await create("Studio");
    await click("New device");
    await page.getByLabel("Device name").fill(" studio ");
    await click("Create and open");
    await page.getByText("A device already has this name.").waitFor();
    await create("Travel");
    await shot("library");
    client = await chromium.launch({
      channel: process.env.VELA_BROWSER_CHANNEL || "chrome",
    });
    await checkFiles("Studio", true);
    await checkFiles("Travel", true);
    await page.setViewportSize({ width: 410, height: 550 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await shot("narrow");
    await click("Sleep Studio");
    await button("Wake and open Studio").waitFor();
    await button("Sleep Travel").waitFor();
    await retryFailedWake();
    await checkFiles("Studio", false);
    await click("Sleep Travel");
    await button("Wake and open Travel").waitFor();
    await click("Sleep Studio");
    await button("Wake and open Studio").waitFor();
    const entries = fs.readdirSync(path.join(root, "devices"));
    assert.equal(entries.length, 2);
    for (const id of entries) {
      assert(fs.existsSync(path.join(root, "dashboard-device-" + id)));
      const directory = path.join(root, "devices", id);
      const name = fs.readFileSync(path.join(directory, "name"), "utf8");
      const settings = JSON.parse(
        fs.readFileSync(path.join(directory, "data", "settings.json"), "utf8"),
      );
      assert.equal(settings.identity.serverName, name);
    }
    // Rehearse an offline data restore for this same disposable device.
    // Preserve its original folder and never copy the WebView or identity.
    const data = path.join(directoryOf("Studio"), "data");
    const copy = path.join(root, "offline-copy");
    fs.cpSync(data, copy, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    fs.renameSync(data, path.join(root, "original-data"));
    fs.cpSync(copy, data, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    await click("Wake and open Studio");
    await button("Sleep Studio").waitFor();
    await checkFiles("Studio", false);
    await click("Wake and open Travel");
    await button("Sleep Travel").waitFor();
    await checkFiles("Travel", false);
    // A regular library must also survive a forced close. Portable uses
    // the user-facing shutdown command before moving the whole folder.
    if (portable) {
      await click("Stop all & close");
      for (let n = 0; n < 100 && proc.exitCode === null; n++) await wait(300);
      assert.equal(proc.exitCode, 0);
    }
    await stop();
    await Promise.all([assertStopped("Studio"), assertStopped("Travel")]);
    if (portable) await movePortable();
    await reopenWithDamagedPeer();
    await click("Wake and open Travel");
    await button("Sleep Travel").waitFor();
    await checkFiles("Travel", false);
    await click("Sleep Travel");
    await button("Wake and open Travel").waitFor();
    if (portable) {
      assert(!fs.existsSync(path.join(disposable, "forbidden")));
      console.log("PASS portable shutdown and relocation across Unicode paths");
    }
    console.log(
      "PASS offline data restore, owner exit and two-device recovery",
    );
    console.log(
      "PASS isolated uploads and file previews across sleep, wake and Desktop restart",
    );
    console.log(
      "PASS two windows, duplicate, independent sleep, wake, persistent profiles, restart",
    );
  } catch (e) {
    if (page) {
      console.log(
        (await page.locator("body").innerText({ timeout: 2000 })).slice(0, 420),
      );
      await shot("failure");
    }
    throw e;
  } finally {
    if (client) await client.close();
    await stop();
    fs.rmSync(disposable, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 500,
    });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
