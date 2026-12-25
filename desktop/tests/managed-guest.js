(async () => {
  const run = crypto.randomUUID();
  let count = 0;
  async function put(key, value) {
    const r = await fetch("/api/files", {
      method: "POST",
      headers: { "X-Filename": key },
      body: value,
    });
    if (r.status !== 201) throw Error("file " + r.status);
  }
  async function json(path, payload) {
    const response = await fetch(
      "/api/" + path,
      payload
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        : {},
    );
    if (!response.ok) throw Error(path + " " + response.status);
    return response.json();
  }
  try {
    await put("progress.txt", "login");
    await json("login", { user: "tester", password: "fixture-pw" });
    const instruction = await fetch("/api/files/write.txt");
    const body = instruction.ok ? await instruction.text() : "";
    if (body) {
      await json("notes", { body });
      await put("shared.txt", body);
    }
    async function report() {
      const user = (await json("me")).user;
      const notes = (await json("notes")).notes.map((row) => row.body);
      const file = await (await fetch("/api/files/shared.txt")).text();
      await put(
        "seen.json",
        JSON.stringify({
          user,
          notes,
          file,
          run,
          count: ++count,
          port: Number(location.port),
          edge: navigator.userAgent.includes("Edg/"),
          framed: window !== window.top,
        }),
      );
    }
    await report();
    if (body === "Travel") {
      while (true) {
        await new Promise((resolve) => setTimeout(resolve, 750));
        await report();
      }
    }
  } catch (error) {
    await put("progress.txt", String(error));
  }
})();
