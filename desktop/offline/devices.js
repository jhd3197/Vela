"use strict";
const byId = id => document.getElementById(id);
const call = (action, value = "") => window.__TAURI_INTERNALS__.invoke("devices", { action, value });
const dialog = byId("modal").closest("dialog");
const restart = byId("restart");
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

function spaceStatus(info) {
  if (!info || !info.total) return "Space unavailable";
  if (!info.available) return "No space left";
  const format = bytes => {
    if (bytes < 2 ** 20) return "<1 MiB";
    if (bytes < 2 ** 30) return Math.floor(bytes / 2 ** 20) + " MiB";
    return (bytes / 2 ** 30).toFixed(1) + " GiB";
  };
  return format(info.available) + " free of " + format(info.total);
}

function render(devices) {
  byId("empty").hidden = devices.length > 0;
  byId("add").hidden = byId("note").hidden = !devices.length;
  const first = !devices.length;
  byId(first ? "first" : "modal").append(form);
  byId("cancel").hidden = first;
  const rows = devices.map(({ name, id, running, stopping }) => {
    const row = byId("card").content.querySelector("article").cloneNode(true);
    const label = name ?? "Device " + id.slice(0, 8);
    row.classList.toggle("running", running && !stopping);
    row.querySelector(".screen").classList.add(["violet", "aqua", "amber"][parseInt(id.slice(0, 6), 16) % 3]);
    row.querySelector("h2").textContent = label;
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
    restart: "Restarting device…",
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
    selected = byId("open-" + value);
  } catch (error) {
    if (editing) {
      byId("problem").textContent = String(error);
      selected = input;
    } else {
      // A failed wake can leave the device asleep. A slow shutdown can
      // leave it stopping. Preserve the original error if storage is gone.
      if (action === "open" || action === "restart" || action === "sleep") {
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
  if (!busy && previous && !dialog.open && !restart.open) refresh().catch(() => {});
});
change("list");
