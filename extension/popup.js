const el = (id) => document.getElementById(id);
let tab;
let hasVideo = false;
let resources = [];
let resourcePage;

function error(e) {
  el("info").textContent = e.message;
  el("retry").hidden = false;
  for (const id of [
    "save",
    "complete",
    "start",
    "manualSave",
    "add",
    "allow",
    "link",
    "unlink",
  ])
    el(id).disabled = true;
}

async function refresh(action, extra = {}, expectedUrl) {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url;
  if (expectedUrl && expectedUrl !== url)
    throw Error("The page changed. Retry to check the active page.");
  el("retry").hidden = true;
  if (!url?.startsWith("http")) throw Error("Open a learning website.");
  let media = {};
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const v =
          document.querySelector("video.html5-main-video") ||
          document.querySelector("video");
        const uploader =
          ["www.youtube.com", "m.youtube.com", "youtube.com"].includes(
            location.hostname,
          ) &&
          document.querySelector(
            'ytd-watch-metadata #owner ytd-channel-name a[href^="/@"]',
          );
        const ownerUrl = uploader?.href;
        const playingMedia =
          v &&
          Number.isFinite(v.duration) &&
          v.duration > 0 &&
          !document.querySelector(
            "#movie_player.ad-showing, #movie_player.ad-interrupting",
          );
        return {
          ...(ownerUrl ? { ownerUrl } : {}),
          ...(playingMedia
            ? { position: v.currentTime, seconds: v.duration }
            : {}),
        };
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
    ...extra,
    ...(action === "manual"
      ? { percent: Number(el("manualPercent").value) }
      : {}),
  });
  if (data.error) throw Error(data.error);
  hasVideo = hasVideo && !data.inherited && data.video_tracking !== false;
  el("save").hidden = !hasVideo || !data.title || !data.tracking_allowed;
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
    : data.ambiguous
      ? "This page matches multiple resources. Open the exact saved URL."
      : tab.title +
        " · Link this page to an existing resource or add it separately.";
  el("linkPanel").hidden = !!data.title || !!data.ambiguous;
  el("unlink").hidden = !data.linked;
  el("unlink").disabled = !data.linked;
  el("linkPanel").open = false;
  el("complete").textContent = data.inherited
    ? "Mark saved resource completed"
    : "Mark as completed";
  el("add").hidden = !!data.title || !!data.ambiguous;
  el("add").disabled = Boolean(data.title);
  for (const id of ["complete", "start", "manualSave"])
    el(id).disabled = !data.title || !data.tracking_allowed;
  for (const id of ["complete", "start", "manualSave", "manualLabel"])
    el(id).hidden = !data.title || !data.tracking_allowed;
  el("allow").hidden =
    !data.title || !!data.inherited || data.video_tracking === false;
  el("save").disabled = !data.title || !data.tracking_allowed || !hasVideo;
  el("manualPercent").disabled = el("manualSave").disabled;
  el("manualPercent").value = data.percent || 0;
  el("allow").disabled = false;
  if (["add", "link", "unlink"].includes(action))
    chrome.tabs.sendMessage(tab.id, { refresh: true }).catch(() => {});
}

function filterResources() {
  const term = el("resourceSearch").value.trim().toLowerCase();
  const host = new URL(resourcePage).hostname.replace(/^www\./, "");
  const results = resources.filter((r) =>
    (r.title + " " + r.host).toLowerCase().includes(term),
  );
  results.sort(
    (a, b) =>
      Number(b.host.replace(/^www\./, "") === host) -
        Number(a.host.replace(/^www\./, "") === host) ||
      a.title.localeCompare(b.title),
  );
  el("resourceList").replaceChildren(
    ...results.map((r) => new Option(r.title + " · " + r.host, r.id)),
  );
  el("resourceList").selectedIndex = -1;
  el("link").disabled = true;
}
el("linkPanel").ontoggle = async () => {
  if (!el("linkPanel").open) return;
  try {
    resourcePage = tab.url;
    const data = await chrome.runtime.sendMessage({
      action: "find",
      url: resourcePage,
    });
    if (data.error) throw Error(data.error);
    resources = data.resources;
    filterResources();
  } catch (e) {
    error(e);
  }
};
el("resourceSearch").oninput = () => resourcePage && filterResources();
el("resourceList").onchange = () => {
  el("link").disabled = !el("resourceList").value;
};
el("link").onclick = () => {
  const resource = el("resourceList").value;
  if (resource) {
    el("link").disabled = true;
    refresh("link", { resource }, resourcePage).catch(error);
  }
};
el("unlink").onclick = () => refresh("unlink", {}, tab?.url).catch(error);
el("retry").onclick = () => refresh("lookup").catch(error);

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
