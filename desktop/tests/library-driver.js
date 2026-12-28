// Included only in the disposable smoke build. Operate the real library
// controls with no WebView debugger, network listener or script evaluation.
window.addEventListener("DOMContentLoaded", async () => {
  const observe = (state) =>
    window.__TAURI_INTERNALS__.invoke("devices", {
      action: "test-step",
      value: JSON.stringify(state),
    });
  const find = (selector) => document.querySelector(selector);
  try {
    for (;;) {
      while (
        find("#status").textContent ||
        (find("#storage").open && find("#measure").disabled)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const buttons = new Map();
      for (const button of document.querySelectorAll("button")) {
        if (button.disabled || !button.getClientRects().length) continue;
        buttons.set(
          button.getAttribute("aria-label") || button.innerText.trim(),
          button,
        );
      }
      const step = await observe({
        buttons: [...buttons.keys()],
        color: getComputedStyle(document.body).color,
        count: document.querySelectorAll("#list article").length,
        storage: find("#storage").open
          ? {
              title: find("#storage-title").innerText,
              device: find("#device-size").innerText,
              profile: find("#profile-size").innerText,
              drive: find("#drive-space").innerText,
              note: find("#storage-note").innerText,
              fits:
                find("#storage").scrollWidth <= find("#storage").clientWidth,
            }
          : null,
        restart: find("#restart").open
          ? find("#restart-title").innerText
          : null,
        sleepGroup: find("#sleep-group").open
          ? [...document.querySelectorAll("#sleep-names li")].map(
              (item) => item.textContent,
            )
          : null,
        gauges: [...document.querySelectorAll("#gauges text")].map(
          (item) => item.textContent,
        ),
        focus: document.activeElement.id,
        error: find("#message").hidden ? "" : find("#message").innerText,
        problem: find("#problem")?.textContent,
        width: innerWidth,
        fits: document.documentElement.scrollWidth <= innerWidth,
      });
      if (step.name !== undefined) {
        const input = find("#name");
        if (
          input.labels[0].innerText.trim() !== "Device name" ||
          !input.getClientRects().length
        )
          throw Error("Missing device name input");
        input.value = step.name;
        if (step.click) buttons.get(step.click).click();
        else input.form.requestSubmit();
      } else {
        const button = buttons.get(step.click);
        if (!button) throw Error("Button unavailable: " + step.click);
        button.click();
      }
    }
  } catch (error) {
    await observe({ failure: String(error) }).catch(() => {});
  }
});
