const el = (id) => document.getElementById(id);
let tab;
let hasVideo = false;

function error(e) {
  el("info").textContent = e.message;
  for (const id of ["save", "complete", "start", "manualSave", "add", "allow"])
    el(id).disabled = true;
}

async function refresh(action) {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab.url;
  if (!url?.startsWith("http")) throw Error("Open a learning website.");
  let media = {};
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const v =
          document.querySelector("video.html5-main-video") ||
          document.querySelector("video");
        return v &&
          Number.isFinite(v.duration) &&
          v.duration > 0 &&
          !document.querySelector(
            "#movie_player.ad-showing, #movie_player.ad-interrupting",
          )
          ? { position: v.currentTime, seconds: v.duration }
          : {};
      },
    });
    media = result || {};
  } catch {
    // The page may not permit script injection. Manual progress still works.
  }
  hasVideo = !!media.seconds;
  const data = await chrome.runtime.sendMessage({
    action,
    url,
    title: tab.title,
    ...media,
    ...(action === "manual"
      ? { percent: Number(el("manualPercent").value) }
      : {}),
  });
  if (data.error) throw Error(data.error);
  hasVideo = hasVideo && !data.inherited;
  el("save").hidden = !hasVideo;
  el("info").textContent = data.title
    ? [
        data.title,
        ...(data.inherited
          ? ["Linked subpage · Changes apply to the saved resource."]
          : []),
        data.courses.join(", ") || "Unassigned",
        !data.tracking_allowed
          ? "Enroll in an associated course in Learning Hub first."
          : data.percent === 100
            ? "Completed"
            : data.started || data.percent > 0
              ? data.percent + "% complete · In progress"
              : "Not started",
        hasVideo
          ? "Saved position: " + Math.floor(data.position || 0) + " s"
          : "Manual tracking available",
      ].join("\n")
    : tab.title + " · Add this page to your library to track it.";
  el("add").hidden = !!data.title;
  el("add").disabled = Boolean(data.title);
  for (const id of ["complete", "start", "manualSave"])
    el(id).disabled = !data.title || !data.tracking_allowed;
  el("save").disabled = !data.title || !data.tracking_allowed || !hasVideo;
  el("manualPercent").disabled = el("manualSave").disabled;
  el("manualPercent").value = data.percent || 0;
  el("allow").disabled = false;
  if (action === "add")
    chrome.tabs.sendMessage(tab.id, { refresh: true }).catch(() => {});
}

for (const id of ["save", "complete", "add", "start"])
  el(id).onclick = () => refresh(id).catch(error);
el("manualSave").onclick = () => {
  if (el("manualPercent").validity.valid && el("manualPercent").value !== "")
    refresh("manual").catch(error);
};
el("pair").onclick = async () => {
  await chrome.storage.local.set({ key: el("key").value.trim() });
  el("key").value = "";
  refresh("lookup").catch(error);
};
el("hub").onclick = () =>
  chrome.tabs.create({ url: "http://127.0.0.1:8765/#settings" });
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
refresh("lookup").catch(error);
