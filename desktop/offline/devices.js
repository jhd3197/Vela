"use strict";
const byId = id => document.getElementById(id);
const call = (action, value = "") => window.__TAURI_INTERNALS__.invoke("devices", { action, value });
const dialog = byId("modal").closest("dialog");
const restart = byId("restart");
const sleepGroup = byId("sleep-group");
const storage = byId("storage");
const form = byId("editor").content.querySelector("form").cloneNode(true);
const input = form.querySelector("input");
const space = document.createElement("span");
if (window.velaPortable) {
  document.querySelector(".brand").append(window.velaVault ? " Vault" : " Portable");
  const title = byId("portable").querySelector("strong");
  if (window.velaVault) {
    byId("finish").textContent = "Stop all & lock";
    title.textContent = "Vault open";
    byId("portable").replaceChildren(title, "Save changes before locking. Wait for the launcher to confirm the volume is closed.");
  }
  title.append(space);
  document.querySelector("#empty p").textContent = "Each device keeps its apps, files and settings in the Workspace folder on this drive.";
  byId("finish").hidden = byId("portable").hidden = false;
  byId("finish").onclick = () => change("finish");
} else {
  byId("personal").hidden = false;
}
let busy = false;
let previous = "";

function formatSize(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 2 ** 20) return Math.floor(bytes / 1024) + " KiB";
  if (bytes < 2 ** 30) return Math.floor(bytes / 2 ** 20) + " MiB";
  return (bytes / 2 ** 30).toFixed(1) + " GiB";
}

function spaceStatus(info) {
  if (!info || !info.total) return "Space unavailable";
  if (!info.available) return "No space left";
  const format = bytes => bytes < 2 ** 20 ? "<1 MiB" : formatSize(bytes);
  return format(info.available) + " free of " + format(info.total);
}

function showStorage(id, label) {
  byId("storage-name").textContent = label;
  byId("drive-label").textContent = window.velaVault ? "Vault" : window.velaPortable ? "Portable drive" : "This drive";
  byId("backup-tip").textContent = window.velaVault
    ? "Stop all devices and lock the vault. After the launcher confirms closure, copy Personal.vela to a separate drive."
    : window.velaPortable
      ? "Choose Stop all & close, then copy the entire Workspace folder beside Vela.exe to a trusted drive. The copy is unencrypted."
      : "Save your work. Use Sleep or Sleep all and wait for every device to show Asleep. Close Desktop. In File Explorer, enter %LOCALAPPDATA% and copy the entire app.vela.desktop folder to a trusted drive.";
  storage.querySelector("details").open = false;
  const refreshButton = byId("measure");
  const note = byId("storage-note");
  const size = item => {
    if (!item) return "Not created";
    if (item.partial && !item.bytes) return "Unavailable";
    return (item.partial ? "At least " : "") + formatSize(item.bytes);
  };
  const measure = async () => {
    refreshButton.disabled = true;
    byId("device-size").textContent = byId("profile-size").textContent = byId("drive-space").textContent = "—";
    note.textContent = "Checking storage…";
    try {
      const result = await call("storage", id);
      if (!storage.open || refreshButton.onclick !== measure) return;
      byId("device-size").textContent = size(result.device);
      byId("profile-size").textContent = size(result.profile);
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
  byId("empty").hidden = devices.length > 0;
  byId("add").hidden = byId("note").hidden = !devices.length;
  const first = !devices.length;
  byId(first ? "first" : "modal").append(form);
  byId("cancel").hidden = first;
  const awake = devices.filter(device => device.running && !device.stopping);
  byId("sleep-all").hidden = !!window.velaPortable || awake.length < 2;
  byId("sleep-all").onclick = () => {
    byId("sleep-names").replaceChildren(...awake.map(({ name, id }) => {
      const item = document.createElement("li");
      item.dir = "auto";
      item.textContent = name ?? "Device " + id.slice(0, 8);
      return item;
    }));
    sleepGroup.showModal();
  };
  const rows = devices.map(({ name, id, running, stopping }) => {
    const row = byId("card").content.querySelector("article").cloneNode(true);
    const label = name ?? "Device " + id.slice(0, 8);
    row.classList.toggle("running", running && !stopping);
    row.querySelector(".screen").classList.add(["violet", "aqua", "amber"][parseInt(id.slice(0, 6), 16) % 3]);
    row.querySelector("h2").textContent = label;
    const usage = row.querySelector(".storage");
    usage.setAttribute("aria-label", "Storage for " + label);
    usage.onclick = () => showStorage(id, label);
    const state = stopping ? "Stopping…" : running ? "Running" : "Asleep";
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
  document.querySelectorAll("button, input").forEach(el => el.disabled = true);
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
    document.querySelectorAll("button, input").forEach(el => el.disabled = false);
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
byId("add").onclick = () => {
  form.reset();
  byId("problem").textContent = "";
  dialog.showModal();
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
