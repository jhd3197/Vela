"use strict";
const byId = id => document.getElementById(id);
const call = (action, value = "") => window.__TAURI_INTERNALS__.invoke("devices", { action, value });
const dialog = document.querySelector("dialog");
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
  const rows = devices.map(({ name, id, running }) => {
    const row = byId("card").content.querySelector("article").cloneNode(true);
    const label = name ?? "Device " + id.slice(0, 8);
    row.classList.toggle("running", running);
    row.querySelector(".screen").classList.add(["violet", "aqua", "amber"][parseInt(id.slice(0, 6), 16) % 3]);
    row.querySelector("h2").textContent = label;
    const state = running ? "Running" : "Asleep";
    row.querySelector("span").textContent = name ? state : state + " · Can’t read device name";
    const open = row.querySelector(".open");
    open.id = "open-" + id;
    open.textContent = !name ? "Check again" : running ? "Open" : "Wake and open";
    open.setAttribute("aria-label", open.textContent + " " + label);
    open.onclick = () => change(name ? "open" : "list", id);
    const sleep = row.querySelector(".sleep");
    sleep.hidden = !running;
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
    finish: "Stopping devices… Keep this drive connected.", personal: "Opening server…", list: "Loading devices…"
  }[action];
  const focus = document.activeElement;
  document.querySelectorAll("button, input").forEach(el => el.disabled = true);
  let selected;
  let editing = action === "create";
  let completed = false;
  try {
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
  if (!busy && previous && !dialog.open) refresh().catch(() => {});
});
change("list");
