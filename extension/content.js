(() => {
  if (globalThis.hubCompanion) return;
  globalThis.hubCompanion = true;
  let url = "",
    active = false,
    video,
    previous,
    checking = false;
  function save() {
    if (
      !active ||
      url !== location.href ||
      !video ||
      !Number.isFinite(video.duration) ||
      !video.duration ||
      previous === video.currentTime
    )
      return;
    previous = video.currentTime;
    chrome.runtime
      .sendMessage({
        action: "save",
        position: previous,
        seconds: video.duration,
      })
      .then((r) => {
        if (r?.error) previous = null;
      });
  }
  async function check() {
    if (checking) return;
    if (location.href !== url || video !== document.querySelector("video")) {
      checking = true;
      video?.removeEventListener("pause", save);
      active = false;
      url = location.href;
      video = document.querySelector("video");
      try {
        const data = await chrome.runtime.sendMessage({ action: "lookup" });
        if (!data.title || url !== location.href) return;
        active = true;
        if (!video) return;
        function restore() {
          if (
            url !== location.href ||
            video !== document.querySelector("video")
          )
            return;
          if (
            data.position &&
            data.percent < 100 &&
            data.position < video.duration
          )
            video.currentTime = data.position;
          previous = video.currentTime;
          video.addEventListener("pause", save);
        }
        if (video.readyState) restore();
        else video.addEventListener("loadedmetadata", restore, { once: true });
      } finally {
        checking = false;
      }
    } else save();
  }
  chrome.runtime.onMessage.addListener((m) => {
    if (m.refresh) {
      url = "";
      check();
    }
  });
  addEventListener("pagehide", save);
  setInterval(check, 5000);
  check();
})();
