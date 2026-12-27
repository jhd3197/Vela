"use strict";
const byId = id => document.getElementById(id);
const call = (action, value = "") => window.__TAURI_INTERNALS__.invoke("devices", { action, value });
const dialog = byId("modal").closest("dialog");
const restart = byId("restart");
const sleepGroup = byId("sleep-group");
const storage = byId("storage");
const backup = byId("backup");
const form = byId("editor").content.querySelector("form").cloneNode(true);
const input = form.querySelector("input");
const space = document.createElement("span");
if (window.velaPortable) {
  document.querySelector(".brand").append(window.velaVault ? " Vault" : " Portable");
  const title = byId("portable").querySelector("strong");
  if (window.velaVault) {
    byId("finish").querySelector("span").textContent = "Stop all & lock";
    document.querySelector("[data-for=finish]").textContent = "Stop all & lock";
    title.textContent = "Vault open";
    byId("portable").replaceChildren(title, "Save changes before locking. Wait for the launcher to confirm the volume is closed.");
  }
  title.append(space);
  byId("about").textContent = "Each device keeps its apps, files and settings in the Workspace folder on this drive.";
  byId("finish").hidden = byId("portable").hidden = false;
  byId("finish").onclick = () => change("finish");
} else {
  byId("personal").hidden = false;
}
const backupSteps = window.velaVault
  ? "Stop all devices and lock the vault. After the launcher confirms closure, copy Personal.vela to a separate drive."
  : window.velaPortable
    ? "Choose Stop all & close, then copy the entire Workspace folder beside Vela.exe to a trusted drive. The copy is unencrypted."
    : "Save your work. Use Sleep or Sleep all and wait for every device to show Asleep. Close Desktop. In File Explorer, enter %LOCALAPPDATA% and copy the entire app.vela.desktop folder to a trusted drive.";
byId("backup-tip").textContent = byId("backup-steps").textContent = backupSteps;
const driveName = window.velaVault ? "Vault" : window.velaPortable ? "Portable drive" : "This drive";
let busy = false;
let previous = "";
let library = [];

function formatSize(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 2 ** 20) return Math.floor(bytes / 1024) + " KiB";
  if (bytes < 2 ** 30) return Math.floor(bytes / 2 ** 20) + " MiB";
  if (bytes < 2 ** 40) return (bytes / 2 ** 30).toFixed(1) + " GiB";
  return (bytes / 2 ** 40).toFixed(1) + " TiB";
}

function spaceStatus(info) {
  if (!info || !info.total) return "Space unavailable";
  if (!info.available) return "No space left";
  const format = bytes => bytes < 2 ** 20 ? "<1 MiB" : formatSize(bytes);
  return format(info.available) + " free of " + format(info.total);
}

function sizeOf(item) {
  if (!item) return "Not created";
  if (item.partial && !item.bytes) return "Unavailable";
  return (item.partial ? "At least " : "") + formatSize(item.bytes);
}

const labelOf = ({ name, id }) => name ?? "Device " + id.slice(0, 8);
const stateOf = ({ running, stopping }) => stopping ? "Stopping…" : running ? "Running" : "Asleep";

function showStorage(id, label) {
  byId("storage-name").textContent = label;
  byId("drive-label").textContent = driveName;
  storage.querySelector("details").open = false;
  const refreshButton = byId("measure");
  const note = byId("storage-note");
  const measure = async () => {
    refreshButton.disabled = true;
    byId("device-size").textContent = byId("profile-size").textContent = byId("drive-space").textContent = "—";
    note.textContent = "Checking storage…";
    try {
      const result = await call("storage", id);
      if (!storage.open || refreshButton.onclick !== measure) return;
      byId("device-size").textContent = sizeOf(result.device);
      byId("profile-size").textContent = sizeOf(result.profile);
      byId("drive-space").textContent = spaceStatus(result.drive);
      note.textContent = result.device.partial || result.profile?.partial
        ? "Some files could not be counted. Linked folders are excluded."
        : "Sizes are estimates. The device folder includes your apps, files and settings.";
    } catch (error) {
      if (storage.open && refreshButton.onclick === measure) note.textContent = String(error);
    } finally {
      if (refreshButton.onclick === measure) refreshButton.disabled = false;
    }
  };
  refreshButton.onclick = measure;
  storage.showModal();
  measure();
}

function render(devices) {
  const first = !devices.length;
  const firstAdded = !library.length && !first;
  library = devices;
  byId("links").querySelector("[data-for=add]").parentElement.hidden = first;
  byId("go-devices").hidden = first;
  byId("links").querySelector("[data-for=go-devices]").parentElement.hidden = first;
  byId(first ? "first" : "modal").append(form);
  byId("cancel").hidden = first;
  const awake = devices.filter(device => device.running && !device.stopping);
  byId("sleep-all").hidden = !!window.velaPortable || awake.length < 2;
  byId("sleep-all").onclick = () => {
    byId("sleep-names").replaceChildren(...awake.map(device => {
      const item = document.createElement("li");
      item.dir = "auto";
      item.textContent = labelOf(device);
      return item;
    }));
    sleepGroup.showModal();
  };
  byId("count").textContent = first ? "No devices yet"
    : devices.length + (devices.length === 1 ? " device · " : " devices · ") + awake.length + " running";
  const rows = devices.map(device => {
    const { name, id, running, stopping } = device;
    const row = byId("card").content.querySelector("article").cloneNode(true);
    const label = labelOf(device);
    row.classList.toggle("running", running && !stopping);
    row.querySelector(".screen").classList.add(["violet", "aqua", "amber"][parseInt(id.slice(0, 6), 16) % 3]);
    row.querySelector("h2").textContent = label;
    const usage = row.querySelector(".storage");
    usage.setAttribute("aria-label", "Storage for " + label);
    usage.onclick = () => showStorage(id, label);
    const state = stateOf(device);
    row.querySelector("span").textContent = name ? state : state + " · Can’t read device name";
    const open = row.querySelector(".open");
    open.id = "open-" + id;
    const unavailable = !name || stopping;
    open.textContent = unavailable ? "Check again" : running ? "Open" : "Wake and open";
    open.setAttribute("aria-label", open.textContent + " " + label);
    open.onclick = () => change(unavailable ? "list" : "open", id);
    const restartButton = row.querySelector(".restart");
    restartButton.hidden = !running || unavailable;
    restartButton.setAttribute("aria-label", "Restart " + label);
    restartButton.onclick = () => {
      byId("restart-name").textContent = label;
      byId("confirm-restart").onclick = () => {
        restart.close();
        change("restart", id);
      };
      restart.showModal();
    };
    const sleep = row.querySelector(".sleep");
    sleep.hidden = !running || stopping;
    sleep.setAttribute("aria-label", "Sleep " + label);
    sleep.onclick = () => change("sleep", id);
    return row;
  });
  byId("list").replaceChildren(...rows);
  if (first && view !== "resources") show("start");
  else if (!view || (firstAdded && view === "start")) show("devices");
  else if (view === "resources") measureAll();
}

// One section shows at a time. A new library opens on Get started; a saved
// one opens on its devices.
let view = "";
function show(next) {
  view = next;
  for (const name of ["start", "devices", "resources"]) {
    byId(name).hidden = name !== next;
    if (name === next) byId("go-" + name).setAttribute("aria-current", "page");
    else byId("go-" + name).removeAttribute("aria-current");
  }
  byId("remeasure").hidden = next !== "resources";
  if (next === "resources") {
    measureAll();
    watch();
  }
}

const gauges = ["Processor", "Memory", driveName].map(title => {
  const figure = byId("gauge").content.querySelector("figure").cloneNode(true);
  figure.querySelector("strong").textContent = title;
  byId("gauges").append(figure);
  const [first, second] = figure.querySelectorAll("figcaption span");
  return (used, top, bottom = "") => {
    const known = Number.isFinite(used);
    const percent = known ? Math.min(100, Math.max(0, Math.round(used * 100))) : 0;
    figure.classList.toggle("low", percent >= 90);
    figure.querySelector(".used").setAttribute("stroke-dasharray", percent + " 100");
    figure.querySelector("text").textContent = known ? percent + "%" : "—";
    first.textContent = top;
    second.textContent = bottom;
  };
});

// Processor use is the change between two readings, so the first one only
// sets the baseline. Nothing is read while another section is in front.
let baseline = null;
let watching = false;
async function watch() {
  if (watching) return;
  watching = true;
  baseline = null;
  while (view === "resources") {
    // Show the first processor figure soon, then settle into a slower pace.
    const pause = baseline ? 2000 : 700;
    if (!document.hidden) {
      const { cpu, memory, drive } = await call("activity").catch(() => null) ?? {};
      const [showCpu, showMemory, showDrive] = gauges;
      if (!cpu) showCpu(NaN, "Unavailable");
      else if (!baseline) showCpu(NaN, "Measuring…");
      else if (cpu.total > baseline.total) {
        const busyShare = 1 - (cpu.idle - baseline.idle) / (cpu.total - baseline.total);
        showCpu(busyShare, "In use across", "all cores");
      }
      baseline = cpu;
      const report = (show, info) => info?.total
        ? show(1 - info.available / info.total, formatSize(info.total - info.available) + " used", formatSize(info.available) + " free")
        : show(NaN, "Unavailable");
      report(showMemory, memory);
      report(showDrive, drive);
    }
    await new Promise(done => setTimeout(done, pause));
  }
  watching = false;
}

// Measure one device at a time. A newer request replaces an unfinished one.
let measuring = 0;
async function measureAll() {
  const run = ++measuring;
  const rows = library.map(device => {
    const row = document.createElement("tr");
    const name = document.createElement("th");
    name.scope = "row";
    name.dir = "auto";
    name.textContent = labelOf(device);
    row.append(name, ...[stateOf(device), "…", "…"].map(text => {
      const cell = document.createElement("td");
      cell.textContent = text;
      return cell;
    }));
    return row;
  });
  if (!rows.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.textContent = "Create a device to see how much space it uses.";
    row.append(cell);
    rows.push(row);
  }
  byId("usage").replaceChildren(...rows);
  for (const [index, { id }] of library.entries()) {
    const result = await call("storage", id).catch(() => null);
    if (run !== measuring || view !== "resources") return;
    const [, folder, profile] = rows[index].querySelectorAll("td");
    folder.textContent = result ? sizeOf(result.device) : "Unavailable";
    profile.textContent = result ? sizeOf(result.profile) : "Unavailable";
  }
}

// Menu bar behaviour follows Faro's: click to open, then point at the next
// title to switch. Arrow keys, Home, End and Escape work too.
const menus = [...document.querySelectorAll(".menu")].map(item => ({
  title: item.querySelector("button"),
  list: item.querySelector("[role=menu]"),
}));
const openMenu = () => menus.find(menu => !menu.list.hidden);
function toggleMenu(target, focusItem = false) {
  for (const menu of menus) {
    const open = menu === target;
    menu.list.hidden = !open;
    menu.title.setAttribute("aria-expanded", open);
    if (target) menu.title.tabIndex = open ? 0 : -1;
  }
  if (!target) return;
  // Offer only what the toolbar offers right now.
  for (const item of target.list.querySelectorAll("button")) {
    item.hidden = byId(item.dataset.for).hidden;
  }
  const rule = target.list.querySelector("hr");
  if (rule) rule.hidden = !rule.parentElement.querySelector("hr ~ button:not([hidden])");
  if (focusItem) target.list.querySelector("button:not([hidden])")?.focus();
}
for (const menu of menus) {
  menu.title.onclick = () => toggleMenu(menu.list.hidden ? menu : null);
  menu.title.onpointerenter = () => { if (openMenu()) toggleMenu(menu); };
}
byId("menus").onkeydown = event => {
  const index = menus.findIndex(menu => menu.title.parentElement.contains(event.target));
  if (index < 0) return;
  const menu = menus[index];
  const items = [...menu.list.querySelectorAll("button:not([hidden])")];
  const at = items.indexOf(event.target);
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (step) {
    const next = menus[(index + step + menus.length) % menus.length];
    if (openMenu()) toggleMenu(next, at >= 0);
    if (at < 0) {
      for (const other of menus) other.title.tabIndex = other === next ? 0 : -1;
      next.title.focus();
    }
  } else if (event.key === "ArrowDown" && at < 0) toggleMenu(menu, true);
  else if (event.key === "ArrowDown") items[(at + 1) % items.length].focus();
  else if (event.key === "ArrowUp" && at >= 0) items[(at - 1 + items.length) % items.length].focus();
  else if (event.key === "Home" && at >= 0) items[0].focus();
  else if (event.key === "End" && at >= 0) items.at(-1).focus();
  else if (event.key === "Escape" && openMenu()) {
    toggleMenu(null);
    menu.title.focus();
  } else return;
  event.preventDefault();
};
byId("menus").addEventListener("focusout", event => {
  if (openMenu() && !byId("menus").contains(event.relatedTarget)) toggleMenu(null);
});
document.addEventListener("pointerdown", event => {
  if (openMenu() && !event.target.closest(".menu")) toggleMenu(null);
});
// Menu items and links press the button that owns the action.
for (const proxy of document.querySelectorAll("[data-for]")) {
  proxy.addEventListener("click", () => {
    toggleMenu(null);
    byId(proxy.dataset.for).click();
  });
}

async function refresh() {
  if (window.velaPortable) {
    const info = await call("capacity").catch(() => null);
    space.textContent = " · " + spaceStatus(info);
  }
  const devices = await call("list");
  const next = JSON.stringify(devices);
  if (next !== previous) {
    render(devices);
    previous = next;
  }
}

async function change(action, value = "") {
  if (busy) return;
  busy = true;
  byId("message").hidden = byId("retry").hidden = true;
  form.querySelector("#problem").textContent = "";
  const status = byId("status");
  status.textContent = {
    open: "Opening device…", create: "Creating device…", sleep: "Putting device to sleep…",
    restart: "Restarting device…", "sleep-all": "Putting devices to sleep…",
    finish: "Stopping devices… Keep this drive connected.", personal: "Opening server…", list: "Loading devices…"
  }[action];
  const focus = document.activeElement;
  // Sections stay reachable while a slow device starts or stops.
  const controls = "button:not(.rail button), input";
  document.querySelectorAll(controls).forEach(el => el.disabled = true);
  let selected;
  let editing = action === "create";
  let completed = false;
  try {
    if (action === "restart") {
      await call("sleep", value);
      // If startup fails, Try again only reopens the original saved ID.
      action = "open";
    }
    if (editing) {
      value = await call("create", value);
      editing = false;
      action = "open";
      if (dialog.open) dialog.close();
      form.reset();
      await refresh();
      show("devices");
      status.textContent = "Opening device…";
    }
    if (action !== "list") await call(action, value);
    completed = true;
    if (action === "finish") return;
    await refresh();
    selected = action === "sleep-all" ? document.querySelector(".open") : byId("open-" + value);
  } catch (error) {
    if (editing) {
      byId("problem").textContent = String(error);
      selected = input;
    } else {
      // A failed wake can leave the device asleep. A slow shutdown can
      // leave it stopping. Preserve the original error if storage is gone.
      if (["open", "restart", "sleep", "sleep-all", "finish"].includes(action)) {
        await refresh().catch(() => {});
      }
      byId("message").hidden = false;
      byId("message").textContent = String(error);
      byId("retry").hidden = false;
      // Retry opening the saved ID, never creation. If only the final
      // refresh failed, avoid replaying an already completed operation.
      byId("retry").onclick = !completed && (action === "open" || action === "personal")
        ? () => change(action, value)
        : () => change("list");
      selected = byId("retry");
    }
  } finally {
    busy = false;
    status.textContent = "";
    document.querySelectorAll(controls).forEach(el => el.disabled = false);
    (selected || focus)?.focus();
  }
}

byId("personal").onclick = () => change("personal");
byId("keep-running").onclick = () => restart.close();
byId("cancel-sleep").onclick = () => sleepGroup.close();
byId("confirm-sleep").onclick = () => {
  sleepGroup.close();
  change("sleep-all");
};
byId("storage-done").onclick = () => storage.close();
byId("go-start").onclick = () => show("start");
byId("go-devices").onclick = () => show("devices");
byId("go-resources").onclick = () => show("resources");
byId("remeasure").onclick = measureAll;
byId("show-backup").onclick = () => backup.showModal();
byId("backup-done").onclick = () => backup.close();
byId("add").onclick = () => {
  // The first device is created on Get started, without a dialog.
  if (!library.length) show("start");
  else {
    form.reset();
    byId("problem").textContent = "";
    dialog.showModal();
  }
  input.focus();
};
form.querySelector("#cancel").onclick = () => dialog.close();
dialog.oncancel = event => { if (busy) event.preventDefault(); };
form.onsubmit = event => {
  event.preventDefault();
  change("create", input.value);
};
window.addEventListener("focus", () => {
  if (!busy && previous && !document.querySelector("dialog[open]")) refresh().catch(() => {});
});
change("list");
