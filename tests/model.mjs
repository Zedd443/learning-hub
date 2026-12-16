import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  grade,
  courseStep,
  courseTests,
  bundle,
  merge,
  remove,
  percent,
  status,
  resourceTrackingAllowed,
  parseImport,
} from "../src/model.js";
const demo = () => JSON.parse(readFileSync("templates/demo.json"));
test("required lesson completion, shared resources, and cascading deletion", () => {
  const d = demo();
  const c = d.courses[0];
  const l = d.lessons[0];
  const r = d.links[0].resource;
  c.enrolled = true;
  d.progress.push({ id: r, percent: 100 });
  assert.equal(percent(d, "lessons", l), 100);
  assert.equal(percent(d, "courses", c), 25);
  d.lessons[1].optional = true;
  assert.equal(percent(d, "courses", c), 33);
  remove(d, "programs", "S");
  assert.equal(d.courses.length, 32);
  assert.ok(d.resources.find((x) => x.id === r));
  assert.ok(!d.links.find((x) => x.lesson === l.id));
});
test("resource deduplication and quoted CSV", () => {
  const d = demo();
  const rows = parseImport(
    { name: "a.csv" },
    'title,url\n"1,2",https://example.org/\nOther,https://example.org',
  );
  merge(d, rows);
  assert.equal(d.resources.at(-1).title, "1,2");
  assert.throws(() => merge(d, rows));
});
test("question scoring", () => {
  const qs = [{ id: "q", type: "Short answer", answer: "Yes" }];
  assert.deepEqual(grade(qs, { q: " yes " }, 80), {
    status: "Passed",
    score: 100,
  });
  assert.equal(grade(qs, {}, 70).status, "Failed");
  assert.equal(grade([{ type: "Essay" }], {}, 80).status, "Submitted");
});
test("standalone course export includes ancestors and deduplicates on import", () => {
  const d = demo(),
    x = bundle(d, "courses", "S1");
  assert.equal(x.programs.length, 1);
  assert.equal(x.courses.length, 2);
  assert.ok(x.resources.length);
  const copy = demo(),
    n = copy.links.length;
  merge(copy, { ...x, format: "hub-1", scope: "courses" });
  assert.equal(copy.links.length, n);
});

test("previewing courses and zero-only legacy records do not start learning", () => {
  const d = demo(),
    c = d.courses[0],
    l = d.lessons[0],
    r = d.links[0].resource;
  d.progress.push({ id: r, percent: 0, last: 100 });
  assert.equal(status(d, "courses", c), "Not enrolled");
  assert.equal(status(d, "lessons", l), "Not started");
  assert.equal(resourceTrackingAllowed(d, r), false);
  c.enrolled = true;
  assert.equal(status(d, "courses", c), "Not started");
  assert.equal(status(d, "lessons", l), "Not started");
  assert.equal(resourceTrackingAllowed(d, r), true);
  d.progress[0].started = true;
  assert.equal(status(d, "lessons", l), "In progress");
});

test("numeric assessment grading accepts equivalent fractions and applies tolerance", () => {
  const qs = [
    { id: "a", type: "Numeric answer", answer: "1/2", tolerance: 0.001 },
  ];
  for (const a of ["2/4", ".5", "0.5009", "5e-1"])
    assert.deepEqual(grade(qs, { a }, 80), { score: 100, status: "Passed" });
  for (const a of ["", "0.502", "5/0", "0x1", "1-0.5", "0.5 m", "Infinity"])
    assert.deepEqual(grade(qs, { a }, 80), { score: 0, status: "Failed" });
  assert.equal(grade(qs, {}, 80).score, 0);
});

test("all keyed starter assessments grade from their own answer bank", () => {
  const d = demo();
  const ids = new Set(d.questions.map((q) => q.assessment));
  assert.equal(ids.size, 8);
  assert.equal(d.questions.length, 26);
  assert.deepEqual(
    new Set([...ids].map((id) => id[0])),
    new Set(["A", "C", "S"]),
  );
  for (const id of ids) {
    const a = d.assessments.find((x) => x.id === id);
    const qs = d.questions.filter((q) => q.assessment === id);
    assert.equal(
      grade(qs, Object.fromEntries(qs.map((q) => [q.id, q.answer])), a.pass)
        .score,
      100,
    );
    assert.equal(grade(qs, {}, a.pass).score, 0);
  }
});

test("the next action skips optional material, then leads through attempts to the objective", () => {
  const d = demo(),
    c = d.courses[0];
  c.enrolled = true;
  d.lessons[2].optional = d.lessons[3].optional = true;
  assert.equal(courseStep(d, c).item.id, d.lessons[0].id);
  for (const l of d.links.slice(0, 2))
    d.progress.push({ id: l.resource, percent: 100 });
  for (const a of courseTests(d, c)) {
    assert.equal(courseStep(d, c).item.id, a.id);
    d.attempts.push({ assessment: a.id, status: "Submitted" });
    assert.equal(courseStep(d, c).label, "Grade submission");
    assert.notEqual(status(d, "courses", c), "Completed");
    d.attempts.at(-1).status = "Failed";
    assert.equal(courseStep(d, c).label, "Retry assessment");
    d.attempts.at(-1).status = "Passed";
  }
  assert.equal(courseStep(d, c).objective, true);
  assert.equal(status(d, "courses", c), "Review objective");
  c.reviewed = true;
  assert.equal(status(d, "courses", c), "Completed");
  const other = d.courses[1];
  d.lessons = d.lessons.filter((l) => l.module !== "S1m");
  assert.equal(courseStep(d, other).table, "assessments");
});
