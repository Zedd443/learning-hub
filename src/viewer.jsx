import React, { useEffect, useRef, useState } from "react";
import * as pdf from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
pdf.GlobalWorkerOptions.workerSrc = worker;
export function youtube(url) {
  const u = new URL(url);
  if (u.hostname === "youtu.be") return u.pathname.slice(1);
  if (/(^|\.)youtube\.com$/.test(u.hostname))
    return (
      u.searchParams.get("v") ||
      u.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/)?.[1]
    );
}
function Document({ url, progress, save }) {
  const canvas = useRef(),
    [doc, setDoc] = useState(),
    [page, setPage] = useState(progress.page || 1),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const task = pdf.getDocument({ url, isEvalSupported: false });
    task.promise
      .then((v) => {
        if (active) setDoc(v);
      })
      .catch(() => {
        if (active) setError("Preview unavailable. Open the original PDF.");
      });
    return () => {
      active = false;
      task.destroy();
    };
  }, [url]);
  useEffect(() => {
    if (!doc) return;
    let active = true,
      task;
    doc
      .getPage(page)
      .then((p) => {
        if (!active) return;
        const viewport = p.getViewport({ scale: 1.5 });
        const c = canvas.current;
        c.height = viewport.height;
        c.width = viewport.width;
        task = p.render({ canvas: c, viewport });
        return task.promise;
      })
      .catch(() => {
        if (active) setError("Could not render page");
      });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [page, doc]);
  function move(n) {
    setPage(n);
    save({
      page: n,
      pages: doc.numPages,
      percent:
        progress.percent === 100
          ? 100
          : Math.floor((100 * (n - 1)) / doc.numPages),
    });
  }
  return (
    error || (
      <>
        <div className="row">
          <button disabled={page <= 1} onClick={() => move(page - 1)}>
            Previous page
          </button>
          <span>
            {page} / {doc?.numPages || "…"}
          </span>
          <button
            disabled={!doc || page >= doc.numPages}
            onClick={() => move(page + 1)}
          >
            Next page
          </button>
        </div>
        <canvas ref={canvas} />
      </>
    )
  );
}
export default function Viewer({ r, p, save, url }) {
  const video = useRef(),
    frame = useRef(),
    latest = useRef(save),
    played = useRef(false),
    lastSaved = useRef(0);
  latest.current = save;
  const id = youtube(r.url);
  useEffect(() => {
    if (!id) return;
    const target = frame.current;
    let player,
      timer,
      active = true,
      hasPlayed = false;
    function setup() {
      if (!active) return;
      player = new window.YT.Player(target, {
        videoId: id,
        width: "100%",
        height: "100%",
        playerVars: { start: Math.floor(p.position || 0) },
        events: {
          onStateChange: (e) => {
            clearInterval(timer);
            const update = () => {
              if (
                hasPlayed &&
                player?.getDuration?.() &&
                player.getCurrentTime() > 0
              )
                latest.current({
                  position: player.getCurrentTime(),
                  seconds: player.getDuration(),
                });
            };
            if (e.data === 1) {
              hasPlayed = true;
              timer = setInterval(update, 5000);
            }
            if ([0, 2].includes(e.data)) update();
          },
        },
      });
    }
    if (window.YT?.Player) setup();
    else {
      window.onYouTubeIframeAPIReady = setup;
      if (!document.querySelector("#yt-api")) {
        let script = document.createElement("script");
        script.src = "https://www.youtube.com/iframe_api";
        script.id = "yt-api";
        document.head.append(script);
      }
    }
    return () => {
      active = false;
      clearInterval(timer);
      player?.destroy();
    };
  }, [id]);
  if (id)
    return (
      <div className="stage">
        <div ref={frame} />
      </div>
    );
  if (r.type === "PDF" || r.url.startsWith("pdf:"))
    return <Document url={url} progress={p} save={save} />;
  if (/\.(mp4|webm|ogg)(\?|$)/i.test(url))
    return (
      <video
        controls
        ref={video}
        src={url}
        onLoadedMetadata={(e) => (e.target.currentTime = p.position || 0)}
        onPlaying={() => (played.current = true)}
        onTimeUpdate={(e) => {
          let v = e.target;
          if (
            played.current &&
            Number.isFinite(v.duration) &&
            v.currentTime > 0 &&
            Math.abs(v.currentTime - lastSaved.current) >= 5
          ) {
            lastSaved.current = v.currentTime;
            save({ position: v.currentTime, seconds: v.duration });
          }
        }}
        onPause={(e) => {
          if (
            played.current &&
            e.target.currentTime > 0 &&
            Number.isFinite(e.target.duration)
          )
            save({
              position: e.target.currentTime,
              seconds: e.target.duration,
            });
        }}
      />
    );
  return (
    <p>
      Use Open original to study on the publisher’s site. Save your place below.
    </p>
  );
}
