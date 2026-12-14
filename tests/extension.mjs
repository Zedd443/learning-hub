import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const script = readFileSync("extension/content.js", "utf8");
const flush = () => new Promise((resolve) => setImmediate(resolve));
test("external video resume only saves actual playback on a registered, enrolled page", async () => {
  const handlers = new Map(),
    requests = [];
  let registered = true,
    allowed = false,
    ad = false,
    tick;
  const video = {
    currentTime: 0,
    duration: 120,
    paused: true,
    seeking: false,
    readyState: 4,
    addEventListener(event, fn) {
      handlers.set(event, fn);
    },
    removeEventListener(event) {
      handlers.delete(event);
    },
  };
  const location = { href: "https://example.org/lecture" };
  const context = {
    location,
    document: { querySelector: (q) => (q.startsWith("#movie") ? ad : video) },
    chrome: {
      runtime: {
        sendMessage: async (msg) => {
          requests.push({ ...msg });
          return registered
            ? {
                title: "Lecture",
                tracking_allowed: allowed,
                position: 30,
                percent: 25,
              }
            : {};
        },
        onMessage: { addListener() {} },
      },
    },
    addEventListener() {},
    setInterval(fn) {
      tick = fn;
    },
  };
  runInNewContext(script, context);
  await flush();
  assert.equal(video.currentTime, 0);
  assert.equal(requests.filter((r) => r.action === "save").length, 0);
  allowed = true;
  await tick();
  assert.equal(video.currentTime, 30);
  await tick();
  assert.equal(requests.filter((r) => r.action === "save").length, 0);
  video.paused = false;
  handlers.get("playing")();
  video.currentTime = 36;
  await tick();
  await flush();
  assert.equal(requests.at(-1).position, 36);
  assert.equal(requests.at(-1).action, "save");
  ad = true;
  video.currentTime = 40;
  await tick();
  assert.equal(requests.at(-1).position, 36);
  ad = false;
  registered = false;
  location.href = "https://example.org/unregistered";
  await tick();
  video.currentTime = 45;
  await tick();
  assert.equal(requests.filter((r) => r.action === "save").length, 1);
});
