chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  async function run() {
    const { key } = await chrome.storage.local.get("key");
    if (!key) throw Error("Pair the extension in Settings first.");
    if (sender.tab) {
      if (!["lookup", "save"].includes(msg.action) || sender.frameId !== 0)
        throw Error("Invalid request");
      const tab = await chrome.tabs.get(sender.tab.id);
      // Prevent a late message from a previous SPA page overwriting a different resource.
      if (msg.url !== tab.url && msg.url !== sender.url)
        throw Error("Page changed");
      if (tab.url && msg.url !== tab.url) throw Error("Page changed");
    }
    if (!/^https?:/.test(msg.url)) throw Error("Select a learning website.");
    let res;
    try {
      res = await fetch("http://127.0.0.1:8765/api/extension", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + key,
          "X-Hub": "1",
        },
        body: JSON.stringify(msg),
      });
    } catch {
      throw Error("Learning Hub is offline. Run server.py on this computer.");
    }
    const result = await res.json();
    if (!res.ok) throw Error(result.detail);
    return result;
  }
  run()
    .then(reply)
    .catch((e) => reply({ error: e.message }));
  return true;
});
