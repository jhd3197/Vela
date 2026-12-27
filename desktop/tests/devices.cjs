const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  net = require("node:net"),
  assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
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
// The installed variant exercises WebView2 without opening a debug port.
// Screenshots and the separate Portable preview use Playwright directly.
const usePipe = !portable && !process.env.VELA_TEST_SHOTS;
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
let replies, state;

async function step(action) {
  if (action) proc.stdin.write(JSON.stringify(action) + "\n");
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(Error("Desktop did not report its library state")),
      60000,
    );
  });
  try {
    for (;;) {
      const { value, done } = await Promise.race([replies.next(), timeout]);
      if (done) throw Error("Desktop closed the library test pipe");
      if (!value.startsWith("VELA_TEST ")) continue;
      state = JSON.parse(value.slice("VELA_TEST ".length));
      assert(!state.failure, state.failure);
      return;
    }
  } finally {
    clearTimeout(timer);
  }
}

async function launch() {
  if (usePipe) {
    const env = { ...process.env, VELA_SMOKE_ROOT: root, VELA_TEST_PIPE: "1" };
    delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
    delete env.WEBVIEW2_USER_DATA_FOLDER;
    proc = spawn(exe, ["--smoke-devices"], { env, windowsHide: true });
    proc.stderr.pipe(process.stderr, { end: false });
    replies = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
    await step();
    assert.equal(state.color, "rgb(246, 248, 251)");
    console.log("PASS WebView2 library without a debugging port");
    return;
  }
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
  delete env.VELA_TEST_PIPE;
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
    throw new Error(
      "Desktop started but WebView2 did not connect within 60 seconds",
      {
        cause: lastError,
      },
    );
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
    await page
      .locator("#portable strong")
      .filter({
        hasText:
          /Unencrypted workspace · <?\d+(?:\.\d)? [GMT]iB free of \d+(?:\.\d)? [GMT]iB/,
      })
      .waitFor();
    assert.deepEqual(
      await page.evaluate(() =>
        [null, 0, 1, 42 * 2 ** 20].map((available) =>
          spaceStatus(
            available === null ? null : { available, total: 2 ** 36 },
          ),
        ),
      ),
      [
        "Space unavailable",
        "No space left",
        "<1 MiB free of 64.0 GiB",
        "42 MiB free of 64.0 GiB",
      ],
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
const button = (name) =>
  usePipe
    ? {
        waitFor: () =>
          assert(state.buttons.includes(name), JSON.stringify({ name, state })),
        isVisible: () => state.buttons.includes(name),
        isHidden: () => !state.buttons.includes(name),
      }
    : page.getByRole("button", { name, exact: true });
const click = async (name) =>
  usePipe ? step({ click: name }) : button(name).click();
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

function deviceUrl(device) {
  const directory = directoryOf(device);
  const port = Number(fs.readFileSync(path.join(directory, "port"), "ascii"));
  assert(Number.isInteger(port) && port > 1023 && port <= 65535);
  return "http://127.0.0.1:" + port;
}

// Import a disposable copy through the review API, then take the source
// offline. The installed package alone must be enough to reopen the app.
async function installChat(device) {
  const base = deviceUrl(device);
  const folder = path.join(disposable, "source-" + device);
  fs.cpSync(
    path.resolve(__dirname, "../../tests/fixtures/chat-fixture"),
    folder,
    {
      recursive: true,
    },
  );
  const bootstrap = await fetch(base + "/api/session", {
    headers: { "X-Vela-Bootstrap": "1" },
    redirect: "error",
  });
  assert.equal(bootstrap.status, 200);
  const { token } = await bootstrap.json();
  async function post(route, data) {
    const response = await fetch(base + "/api/releases/" + route, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
      redirect: "error",
    });
    assert.equal(response.status, 200, device + " fixture install");
    return response.json();
  }
  const review = await post("prepare", { folder });
  assert.equal(review.id, "chat-fixture");
  assert.deepEqual(review.capabilities, ["storage"]);
  assert.deepEqual(review.operations, []);
  await post(review.review + "/commit", {
    capabilities: ["storage"],
    operations: [],
  });
  fs.renameSync(folder, folder + "-offline");
}

async function checkChat(device, expectedId) {
  const context = await client.newContext();
  try {
    const ui = await context.newPage();
    ui.setDefaultTimeout(18000);
    const base = deviceUrl(device);
    const [session] = await Promise.all([
      ui.waitForResponse(base + "/api/apps/chat-fixture/session"),
      ui.goto(base + "/app/chat-fixture"),
    ]);
    assert.equal(session.status(), 200);
    const { installationId, capabilities } = await session.json();
    assert(installationId);
    assert.deepEqual(capabilities, ["storage"]);
    const frame = ui.frameLocator("iframe");
    const saved = frame.getByText("Saved to your engine", { exact: true });
    await saved.waitFor();
    const { version, services } = await frame
      .locator("body")
      .evaluate(() => window.Vela.system.info());
    assert.equal(version, 1);
    for (const operation of ["storage.read", "storage.write"]) {
      assert.equal(services[operation].granted, true);
      assert.equal(services[operation].available, true);
    }
    for (const operation of [
      "topbar.publish",
      "widgets.publish",
      "surfaces.open",
    ]) {
      assert.equal(services[operation].granted, false);
    }
    const message = "Saved message · " + device;
    if (expectedId === undefined) {
      assert.equal(await frame.locator("article").count(), 0);
      await frame.getByRole("textbox", { name: "Message" }).fill(message);
      await frame.getByRole("button", { name: "Send" }).click();
      await saved.waitFor();
    } else {
      assert.equal(installationId, expectedId);
    }
    const entries = frame.locator("article");
    assert.equal(await entries.count(), 2);
    assert((await entries.first().innerText()).endsWith(message));
    assert(
      (await entries.last().innerText()).endsWith("You wrote: " + message),
    );
    const { value, revision } = await frame
      .locator("body")
      .evaluate(() => window.Vela.storage.read());
    assert.equal(revision, 1);
    assert.deepEqual(value.messages, [
      { role: "user", text: message },
      { role: "echo", text: "You wrote: " + message },
    ]);
    return installationId;
  } finally {
    await context.close();
  }
}

async function checkFiles(device, upload) {
  const context = await client.newContext({
    viewport: { width: 1160, height: 760 },
    acceptDownloads: true,
  });
  try {
    const ui = await context.newPage();
    ui.setDefaultTimeout(18000);
    await ui.goto(deviceUrl(device) + "/files");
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

async function submitName(name, viaButton = false) {
  if (usePipe)
    return step({ name, click: viaButton ? "Create and open" : undefined });
  await page.getByLabel("Device name").fill(name);
  if (viaButton) await click("Create and open");
  else await page.getByLabel("Device name").press("Enter");
}

async function create(name) {
  await submitName(name);
  await button("Sleep " + name).waitFor();
  if (!usePipe)
    await page.waitForFunction(
      () => !document.querySelector("#personal").disabled,
    );
}

async function readStorage(name) {
  await button("Refresh").waitFor();
  let report;
  if (usePipe) {
    report = state.storage;
  } else {
    await page.locator("#measure:enabled").waitFor();
    report = await page.locator("#storage").evaluate((dialog) => ({
      title: dialog.querySelector("#storage-title").innerText,
      device: dialog.querySelector("#device-size").innerText,
      profile: dialog.querySelector("#profile-size").innerText,
      drive: dialog.querySelector("#drive-space").innerText,
      note: dialog.querySelector("#storage-note").innerText,
      fits: dialog.scrollWidth <= dialog.clientWidth,
    }));
  }
  assert.equal(report.title, "Storage for " + name);
  assert.match(report.device, /[KMGT]?i?B$/);
  assert.match(report.profile, /[KMGT]?i?B$/);
  assert.match(report.drive, / free of /);
  assert(report.fits);
  return report;
}

async function checkStorage() {
  // Both devices are asleep. A large file in Studio must not count toward
  // Travel, even when a directory link points at the other device.
  const marker = path.join(directoryOf("Studio"), "storage-test.bin");
  const link = path.join(directoryOf("Travel"), "linked-studio");
  await click("Storage for Travel");
  const travel = await readStorage("Travel");
  await click("Done");
  await click("Storage for Studio");
  const studio = await readStorage("Studio");
  await shot("storage");
  fs.writeFileSync(marker, "", { flag: "wx" });
  try {
    fs.truncateSync(marker, 32 * 1024 * 1024);
    await click("Refresh");
    const larger = await readStorage("Studio");
    assert.notEqual(larger.device, studio.device);
    await click("Done");
    fs.symlinkSync(directoryOf("Studio"), link, "junction");
    try {
      await click("Storage for Travel");
      const linked = await readStorage("Travel");
      assert.equal(
        linked.device.replace(/^At least /, ""),
        travel.device.replace(/^At least /, ""),
      );
      assert.match(linked.note, /excluded/);
      await click("Done");
    } finally {
      fs.unlinkSync(link);
    }
  } finally {
    fs.unlinkSync(marker);
  }
  await button("Wake and open Studio").waitFor();
  await button("Wake and open Travel").waitFor();
  await Promise.all([assertStopped("Studio"), assertStopped("Travel")]);
  console.log(
    "PASS storage refresh excludes linked folders and leaves both devices asleep",
  );
}

async function sleepPair() {
  if (portable) {
    assert(await button("Sleep all").isHidden());
    await click("Sleep Travel");
    await button("Wake and open Travel").waitFor();
    await click("Sleep Studio");
  } else {
    const urls = [deviceUrl("Studio"), deviceUrl("Travel")];
    await click("Sleep all");
    await button("Keep running").waitFor();
    if (usePipe) {
      assert.deepEqual(state.sleepGroup, ["Studio", "Travel"]);
      assert.equal(state.focus, "cancel-sleep");
    } else {
      const dialog = page.getByRole("dialog", { name: "Sleep all devices?" });
      await dialog.waitFor();
      assert.deepEqual(await dialog.locator("li").allTextContents(), [
        "Studio",
        "Travel",
      ]);
      assert.equal(
        await page.evaluate(() => document.activeElement.id),
        "cancel-sleep",
      );
    }
    await shot("sleep-all");
    await click("Keep running");
    assert.deepEqual([deviceUrl("Studio"), deviceUrl("Travel")], urls);
    await checkFiles("Studio", false);
    await checkFiles("Travel", false);
    await click("Sleep all");
    await click("Sleep devices");
  }
  await button("Wake and open Studio").waitFor();
  await button("Wake and open Travel").waitFor();
  assert(await button("Sleep all").isHidden());
  await Promise.all([assertStopped("Studio"), assertStopped("Travel")]);
  if (!portable)
    console.log(
      "PASS cancel keeps both devices open, Sleep all stops both and keeps the library open",
    );
}

// Real readings from this computer. The processor needs two samples, so ask
// again until every gauge shows a percentage.
async function checkResources() {
  await click("Resources");
  let gauges;
  for (let n = 0; n < 20; n++) {
    gauges = usePipe
      ? state.gauges
      : await page.locator("#gauges text").allTextContents();
    if (gauges.every((value) => /^\d+%$/.test(value))) break;
    await wait(400);
    await click("Measure again");
  }
  assert.equal(gauges.length, 3);
  for (const value of gauges) assert.match(value, /^(\d\d?|100)%$/);
  if (usePipe) assert(state.fits, JSON.stringify(state));
  assert(await button("Restart Studio").isHidden());
  await shot("resources");
  await click("Get started");
  await shot("start");
  await click("Devices");
  await button("Sleep Studio").waitFor();
  await button("Sleep Travel").waitFor();
  console.log("PASS live processor, memory and drive readings on Resources");
}

async function restartStudio() {
  const studio = directoryOf("Studio");
  const port = path.join(studio, "port");
  const peerPort = path.join(directoryOf("Travel"), "port");
  const peerStamp = fs.statSync(peerPort).mtimeMs;
  const first = fs.readFileSync(port);
  await click("Restart Studio");
  await button("Keep running").waitFor();
  if (usePipe) {
    assert.equal(state.restart, "Restart Studio?");
    assert.equal(state.focus, "keep-running");
  } else {
    await page.getByRole("dialog", { name: "Restart Studio?" }).waitFor();
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "keep-running",
    );
  }
  await shot("restart");
  await click("Keep running");
  assert.deepEqual(fs.readFileSync(port), first);
  await checkFiles("Studio", false);

  // Only a fresh child writes this file. Removing the preference while
  // the fixture is running also proves Cancel did not schedule a restart.
  fs.unlinkSync(port);
  await click("Restart Studio");
  await click("Restart device");
  if (!usePipe)
    await page.waitForFunction(
      () => !document.querySelector("#status").textContent,
    );
  await button("Sleep Studio").waitFor();
  assert.equal(directoryOf("Studio"), studio);
  await checkFiles("Studio", false);
  await checkFiles("Travel", false);
  assert.equal(fs.statSync(peerPort).mtimeMs, peerStamp);

  // Simulate a drive error during the wake half. Recovery must reopen the
  // original device without replaying the stop or replacing its peer.
  const saved = port + ".saved";
  fs.renameSync(port, saved);
  try {
    fs.mkdirSync(port);
    await click("Restart Studio");
    await click("Restart device");
    await button("Try again").waitFor();
    await button("Wake and open Studio").waitFor();
    assert(await button("Restart Studio").isHidden());
    await checkFiles("Travel", false);
  } finally {
    fs.rmdirSync(port);
    fs.renameSync(saved, port);
  }
  await click("Try again");
  await button("Sleep Studio").waitFor();
  assert.equal(directoryOf("Studio"), studio);
  assert.equal(fs.statSync(peerPort).mtimeMs, peerStamp);
  await checkFiles("Studio", false);
  console.log(
    "PASS cancel, restart and retry on one device while its peer stays running",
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
    assert(usePipe ? state.error : await page.locator("#message").isVisible());
    await checkFiles("Travel", false);
  } finally {
    fs.rmdirSync(lock);
    fs.renameSync(saved, lock);
  }
  await click("Try again");
  await button("Sleep Studio").waitFor();
  assert.equal(directoryOf("Studio"), directory);
  assert.equal(
    usePipe ? state.count : await page.locator("#list article").count(),
    2,
  );
  assert(await button("Try again").isHidden());
  console.log("PASS Try again wakes the original device after a failed start");
}

async function recoverMissingData() {
  const directory = directoryOf("Studio");
  const data = path.join(directory, "data");
  const saved = path.join(root, "saved-studio");
  const marker = path.join(directory, "initialized");
  const originalPort = fs.readFileSync(path.join(directory, "port"));
  const peerPort = path.join(directoryOf("Travel"), "port");
  const peerStamp = fs.statSync(peerPort).mtimeMs;
  assert(fs.existsSync(marker));
  // Older builds had a dashboard profile but no initialization marker.
  fs.unlinkSync(marker);
  fs.renameSync(data, saved);
  try {
    await click("Wake and open Studio");
    await button("Try again").waitFor();
    const message = usePipe
      ? state.error
      : await page.locator("#message").innerText();
    assert.match(message, /saved settings for “Studio”/);
    assert.match(message, /restore a backup/);
    assert(!fs.existsSync(data));
    assert(!fs.existsSync(marker));
    assert.deepEqual(
      fs.readFileSync(path.join(directory, "port")),
      originalPort,
    );
    await assertStopped("Studio");
    await checkFiles("Travel", false);
    await shot("missing-data");
  } finally {
    fs.renameSync(saved, data);
  }
  await click("Try again");
  await button("Sleep Studio").waitFor();
  assert(fs.existsSync(marker));
  assert.equal(directoryOf("Studio"), directory);
  assert.equal(fs.statSync(peerPort).mtimeMs, peerStamp);
  await checkFiles("Studio", false);
  console.log(
    "PASS missing data stays missing until restored, then the original device reopens without restarting its peer",
  );
}

async function reopenWithDamagedPeer(studioId) {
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
    await checkChat("Studio", studioId);
    await click("Sleep Studio");
    await button("Wake and open Studio").waitFor();
    assert.deepEqual(fs.readFileSync(name), invalid);
  } finally {
    fs.writeFileSync(name, original);
  }
  await click("Check again " + label);
  await button("Wake and open Travel").waitFor();
  assert.equal(directoryOf("Travel"), directory);
  console.log(
    "PASS one unreadable name leaves the other device usable and recovers in place",
  );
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
    assert(await button("Sleep all").isHidden());
    await click("New device");
    await submitName(" studio ", true);
    const duplicate = "A device already has this name.";
    if (usePipe) assert.equal(state.problem, duplicate);
    else await page.getByText(duplicate).waitFor();
    await create("Travel");
    await shot("library");
    await checkResources();
    client = await chromium.launch({
      channel: process.env.VELA_BROWSER_CHANNEL || "chrome",
    });
    await checkFiles("Studio", true);
    await checkFiles("Travel", true);
    await installChat("Studio");
    await installChat("Travel");
    const studioId = await checkChat("Studio");
    const travelId = await checkChat("Travel");
    assert.notEqual(studioId, travelId);
    if (usePipe) {
      assert(
        state.width > 0 && state.width <= 410 && state.fits,
        JSON.stringify(state),
      );
    } else {
      await page.setViewportSize({ width: 410, height: 550 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await shot("narrow");
    await restartStudio();
    await click("Sleep Studio");
    await button("Wake and open Studio").waitFor();
    await button("Sleep Travel").waitFor();
    await retryFailedWake();
    await checkFiles("Studio", false);
    await click("Sleep Studio");
    await button("Wake and open Studio").waitFor();
    await recoverMissingData();
    await sleepPair();
    await checkStorage();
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
    await checkChat("Studio", studioId);
    await checkChat("Travel", travelId);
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
    await reopenWithDamagedPeer(studioId);
    await click("Wake and open Travel");
    await button("Sleep Travel").waitFor();
    await checkFiles("Travel", false);
    await checkChat("Travel", travelId);
    console.log(
      "PASS independent SDK app installs, storage grants and messages after offline restore and launcher restart",
    );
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
    if (usePipe) console.log("Last library state", state);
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
