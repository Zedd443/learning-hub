chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  async function run() {
    const { key } = await chrome.storage.local.get("key");
    if (!key) throw Error("Pair the extension in Settings first.");
    const url = sender.tab ? sender.url : msg.url;
    if (
      sender.tab &&
      (!["lookup", "save"].includes(msg.action) || sender.frameId !== 0)
    )
      throw Error("Invalid request");
    if (!/^https?:/.test(url)) throw Error("Select a learning website.");
    const res = await fetch("http://127.0.0.1:8765/api/extension", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
        "X-Hub": "1",
      },
      body: JSON.stringify({ ...msg, url }),
    });
    const result = await res.json();
    if (!res.ok) throw Error(result.detail);
    return result;
  }
  run()
    .then(reply)
    .catch((e) => reply({ error: e.message }));
  return true;
});
