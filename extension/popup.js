const el = (id) => document.getElementById(id);
let tab;
function error(e) {
  el("info").textContent = e.message;
}
async function refresh(action) {
  const url = tab.url;
  if (!url?.startsWith("http")) throw Error("Open a learning website.");
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const v = document.querySelector("video");
      return v && Number.isFinite(v.duration)
        ? { position: v.currentTime, seconds: v.duration }
        : {};
    },
  });
  const data = await chrome.runtime.sendMessage({
    action,
    url,
    title: tab.title,
    ...result,
  });
  if (data.error) throw Error(data.error);
  el("info").textContent = data.title
    ? [
        data.title,
        data.courses.join(", ") || "Unassigned",
        data.percent === 100 ? "Completed" : data.percent + "% complete",
        "Saved position: " + Math.floor(data.position || 0) + " s",
      ].join("\n")
    : tab.title + " · Not registered";
  el("add").hidden = !!data.title;
  el("save").disabled = el("complete").disabled = !data.title;
  if (action === "add")
    chrome.tabs.sendMessage(tab.id, { refresh: true }).catch(() => {});
}
for (const id of ["save", "complete", "add"])
  el(id).onclick = () => refresh(id).catch(error);
el("pair").onclick = async () => {
  await chrome.storage.local.set({ key: el("key").value.trim() });
  el("key").value = "";
  refresh("lookup").catch(error);
};
el("allow").onclick = async () => {
  try {
    const u = new URL(tab.url),
      pattern = u.protocol + "//" + u.hostname + "/*";
    if (!(await chrome.permissions.request({ origins: [pattern] }))) return;
    const id =
      "hub-" +
      u.hostname.replace(/[^a-z0-9]/g, "-") +
      "-" +
      u.protocol.slice(0, -1);
    if (
      !(await chrome.scripting.getRegisteredContentScripts({ ids: [id] }))
        .length
    )
      await chrome.scripting.registerContentScripts([
        { id, js: ["content.js"], matches: [pattern] },
      ]);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
    el("allow").textContent = "Auto-resume enabled";
  } catch (e) {
    error(e);
  }
};
chrome.tabs
  .query({ active: true, currentWindow: true })
  .then(([t]) => {
    tab = t;
    return refresh("lookup");
  })
  .catch(error);
