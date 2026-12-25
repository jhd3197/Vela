// Runs only in the temporary dashboard copy, before the normal React entry.
(async () => {
  if (window !== window.top || location.hostname !== "127.0.0.1") return;
  if (location.pathname !== "/") return;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  history.replaceState(null, "", "/settings#updates");
  for (let i = 0; i < 240; i++) {
    await pause(250);
    const pane = document.querySelector("#settings-updates");
    const link = pane?.querySelector("input[readonly]");
    if (
      link?.value !== "https://github.com/jhd3197/Vela/releases/latest" ||
      !link.getClientRects().length ||
      !pane.textContent.includes("Copy release link") ||
      !pane.textContent.includes("Vela-Desktop-Setup.exe")
    )
      continue;
    const { token } = await (
      await fetch("/api/session", { headers: { "X-Vela-Bootstrap": "1" } })
    ).json();
    const headers = { Authorization: "Bearer " + token };
    for (let attempt = 0; attempt < 120; attempt++) {
      const res = await fetch("/api/managed/fixture-notes/status", { headers });
      if (res.ok && (await res.json()).managed?.state === "ready") {
        location.replace("/app/fixture-notes");
        return;
      }
      await pause(500);
    }
    return;
  }
})();
