(() => {
  if (globalThis.hubCompanion) return;
  globalThis.hubCompanion = true;

  let url,
    video,
    eligible = false,
    played = false,
    previous,
    pending = false;
  let generation = 0,
    checking = false;

  function player() {
    return (
      document.querySelector("video.html5-main-video") ||
      document.querySelector("video")
    );
  }

  function advertising() {
    return !!document.querySelector(
      "#movie_player.ad-showing, #movie_player.ad-interrupting",
    );
  }

  function send(action, extra = {}) {
    return chrome.runtime.sendMessage({ action, url, ...extra });
  }

  function save() {
    if (
      !eligible ||
      !played ||
      pending ||
      url !== location.href ||
      video !== player() ||
      advertising() ||
      video.seeking ||
      !Number.isFinite(video.duration) ||
      video.duration <= 0 ||
      video.currentTime <= 0 ||
      previous === video.currentTime
    )
      return;
    const position = video.currentTime,
      seconds = video.duration,
      session = generation;
    pending = true;
    send("save", { position, seconds })
      .then((result) => {
        if (session !== generation) return;
        if (result?.error) eligible = false;
        else previous = position;
      })
      .catch(() => {})
      .finally(() => {
        pending = false;
      });
  }

  function playing() {
    if (eligible && !advertising()) played = true;
  }

  function unbind() {
    video?.removeEventListener("playing", playing);
    video?.removeEventListener("pause", save);
    video?.removeEventListener("ended", save);
  }

  async function check() {
    if (checking) return;
    const current = player(),
      nextUrl = location.href;
    if (url !== nextUrl || current !== video) {
      unbind();
      generation++;
      url = nextUrl;
      video = current;
      eligible = played = false;
      previous = undefined;
    }
    if (!video || advertising()) return;
    if (eligible) {
      if (!video.paused && !video.seeking) played = true;
      save();
      return;
    }
    checking = true;
    try {
      const session = generation;
      const data = await send("lookup");
      if (
        session !== generation ||
        url !== location.href ||
        video !== player() ||
        !data?.title ||
        !data.tracking_allowed ||
        data.inherited ||
        data.video_tracking === false ||
        advertising()
      )
        return;
      if (!video.readyState || !Number.isFinite(video.duration)) return;
      eligible = true;
      if (
        data.position > 0 &&
        data.percent < 100 &&
        data.position < video.duration &&
        video.currentTime < 2
      )
        video.currentTime = data.position;
      previous = video.currentTime;
      video.addEventListener("playing", playing);
      video.addEventListener("pause", save);
      video.addEventListener("ended", save);
      if (!video.paused && !video.seeking) played = true;
    } catch {
      // Retry when the local server becomes available again.
    } finally {
      checking = false;
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.refresh) {
      unbind();
      eligible = false;
      check();
    }
  });
  addEventListener("pagehide", save);
  setInterval(check, 5000);
  check();
})();
