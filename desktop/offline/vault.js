"use strict";
const el = id => document.getElementById(id);
let busy = false;
function render(info) {
  const {provider, exists, retry, fresh, message, locked} = info;
  const setup = !exists && !retry;
  const name = retry ? "Still mounted" : locked ? "Locked" : setup ? "Setup" : "Personal.vela";
  el("state").textContent = name;
  el("title").textContent = retry ? "Keep this drive connected" : locked ? "Your vault is closed" :
    setup ? "Create your first vault" : "Open your personal vault";
  el("description").textContent = retry ? "Close any files or windows using the volume. Vela will retry without forcing it closed." :
    locked ? "Close Vela Vault, then use Safely Remove Hardware in Windows before unplugging the drive." :
    setup ? "Choose an encrypted file container in the VeraCrypt wizard. Save it at the path below. Never select a partition or drive." :
    "Personal.vela · " + (info.size / 1073741824).toFixed(2) + " GiB. Enter your password in VeraCrypt to open Devices.";
  el("path").hidden = !setup;
  el("path").textContent = setup ? info.path : "";
  const notice = message || (!provider ? "Install VeraCrypt for Windows in C:\\Program Files\\VeraCrypt to continue." : "");
  el("message").hidden = !notice;
  el("message").textContent = notice;
  const action = !provider ? "status" : retry ? "lock" : setup ? "create" : fresh ? "initialize" : "unlock";
  el("action").hidden = false;
  el("action").textContent = {status:"Check again",lock:"Retry lock",create:"Open VeraCrypt wizard",
    initialize:"Unlock and set up",unlock:"Unlock with VeraCrypt"}[action];
  el("action").onclick = () => request(action);
  el("initialize").hidden = !provider || !exists || retry || fresh || locked;
  el("hint").textContent = retry ? "If this keeps happening, check the mount in VeraCrypt." :
    "Use a trusted computer. Programs on this computer can see an open vault and may retain traces.";
}
async function request(action) {
  if (busy) return;
  busy = true;
  el("message").hidden = el("initialize").hidden = true;
  el("action").disabled = true;
  el("action").textContent = action === "lock" ? "Checking lock…" : "Waiting for VeraCrypt…";
  try {
    render(await window.__TAURI_INTERNALS__.invoke("vault",{action}));
  } catch (error) {
    el("state").textContent = "Check drive";
    el("message").textContent = String(error);
    el("message").hidden = el("action").hidden = false;
    el("action").textContent = "Check again";
    el("action").onclick = () => request("status");
  } finally {
    el("action").disabled = busy = false;
  }
}
el("initialize").onclick = () => request("initialize");
request("status");
