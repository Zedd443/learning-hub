import Papa from "papaparse";
export const uid = () => crypto.randomUUID();
export const hierarchy = [
  "programs",
  "semesters",
  "courses",
  "modules",
  "lessons",
];
export const fields = {
  programs: "Program",
  semesters: "Semester",
  courses: "Course",
  modules: "Module",
  lessons: "Lesson",
  resources: "Resource",
  assessments: "Assessment",
  bookmarks: "Bookmark",
};
export const kinds = [
  "Video lecture",
  "Article",
  "Textbook",
  "Lecture notes",
  "PDF",
  "Interactive exercise",
  "Problem set",
  "Examination",
  "External course",
];
export const questions = [
  "Multiple choice",
  "True / false",
  "Short answer",
  "Numeric answer",
  "Essay",
  "Problem set",
  "Practical assignment",
  "External examination",
];
export const tables = [
  ...hierarchy,
  "resources",
  "links",
  "progress",
  "assessments",
  "questions",
  "attempts",
  "bookmarks",
];
export const singular = (t) => t.slice(0, -1);
export const find = (d, t, id) => d[t].find((x) => x.id === id);
export function path(d, t, x) {
  if (!x) return {};
  if (t === "bookmarks" || t === "assessments") {
    const target = Object.keys(fields).find((k) => x[singular(k)]);
    return {
      ...(target ? path(d, target, find(d, target, x[singular(target)])) : {}),
      [t]: x,
    };
  }
  const prev = hierarchy[hierarchy.indexOf(t) - 1];
  return {
    ...(prev ? path(d, prev, find(d, prev, x[singular(prev)])) : {}),
    [t]: x,
  };
}
export function lessons(d, t, x) {
  if (t === "courses") {
    const ids = new Set(
      d.modules.filter((m) => m.course === x.id).map((m) => m.id),
    );
    return d.lessons.filter((l) => ids.has(l.module));
  }
  return d.lessons.filter((l) => path(d, "lessons", l)[t]?.id === x.id);
}
export function materials(d, id) {
  return d.links
    .filter((a) => a.lesson === id)
    .map((a) => find(d, "resources", a.resource));
}
export function meaningfulProgress(p) {
  return !!(p && (p.started || p.percent > 0 || p.position > 0 || p.page > 1));
}
export function enrolled(d, t, x) {
  return !!path(d, t, x).courses?.enrolled;
}
export function resourceTrackingAllowed(d, id) {
  const linked = d.links.filter((a) => a.resource === id);
  return (
    !linked.length ||
    linked.some((a) => enrolled(d, "lessons", find(d, "lessons", a.lesson)))
  );
}
export function percent(d, t, x) {
  if (t === "resources") return find(d, "progress", x.id)?.percent || 0;
  if (t === "lessons") {
    if (!enrolled(d, t, x)) return 0;
    const links = d.links.filter((l) => l.lesson === x.id && !l.optional);
    if (!links.length) return x.done ? 100 : 0;
    return Math.floor(
      links.reduce(
        (n, a) =>
          n +
          (x.scopedResource === a.resource
            ? x.sectionPercent || 0
            : find(d, "progress", a.resource)?.percent || 0),
        0,
      ) / links.length,
    );
  }
  if (t === "programs" || t === "semesters") {
    const terms = new Set(
      t === "semesters"
        ? [x.id]
        : d.semesters.filter((s) => s.program === x.id).map((s) => s.id),
    );
    const core = d.courses.filter((c) => terms.has(c.semester) && !c.optional);
    const exams = d.assessments.filter((a) => terms.has(a.semester));
    const done =
      core.filter((c) => c.enrolled && c.reviewed && courseStep(d, c).objective)
        .length +
      exams.filter((a) => status(d, "assessments", a) === "Passed").length;
    return Math.floor((100 * done) / (core.length + exams.length || 1));
  }
  const list = lessons(d, t, x).filter((l) => !l.optional);
  return list.length
    ? Math.floor(
        (100 * list.filter((l) => percent(d, "lessons", l) === 100).length) /
          list.length,
      )
    : 0;
}
export function status(d, t, x) {
  if (t === "assessments")
    return (
      d.attempts.filter((a) => a.assessment === x.id).at(-1)?.status ||
      "Not started"
    );
  if (t === "courses") {
    if (!x.enrolled) return "Not enrolled";
    const step = courseStep(d, x);
    if (step.objective) return x.reviewed ? "Completed" : "Review objective";
    if (step.table === "assessments") return step.label;
  }
  if (t === "lessons" && !enrolled(d, t, x)) return "Not started";
  const p = percent(d, t, x);
  if (p === 100) return "Completed";
  const started =
    t === "resources"
      ? meaningfulProgress(find(d, "progress", x.id))
      : lessons(d, t, x).some(
          (l) =>
            enrolled(d, "lessons", l) &&
            (l.started ||
              materials(d, l.id).some(
                (r) =>
                  r.id !== l.scopedResource &&
                  meaningfulProgress(find(d, "progress", r.id)),
              )),
        );
  return started || p > 0 ? "In progress" : "Not started";
}
export function remove(d, t, id) {
  d[t] = d[t].filter((x) => x.id !== id);
  const next = hierarchy[hierarchy.indexOf(t) + 1];
  if (hierarchy.includes(t) && next)
    for (const item of d[next].filter((x) => x[singular(t)] === id))
      remove(d, next, item.id);
  for (const a of d.assessments.filter((x) => x[singular(t)] === id))
    remove(d, "assessments", a.id);
  if (t === "courses")
    for (const c of d.courses) c.requires = c.requires?.filter((v) => v !== id);
  if (t === "resources") d.progress = d.progress.filter((p) => p.id !== id);
  for (const key of ["links", "questions", "attempts", "bookmarks"])
    d[key] = d[key].filter((x) => x[singular(t)] !== id);
}
// Supports plain decimals, scientific notation and simple fractions. No expression evaluation.
export function numericValue(value) {
  if (typeof value !== "string") return NaN;
  const parts = value
    .trim()
    .replaceAll("−", "-")
    .split(/\s*\/\s*/);
  const number = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i;
  if (
    parts.length > 2 ||
    parts.some((part) => !number.test(part) || !Number.isFinite(Number(part)))
  )
    return NaN;
  const valueNumber =
    parts.length === 1 ? Number(parts[0]) : Number(parts[0]) / Number(parts[1]);
  return Number.isFinite(valueNumber) ? valueNumber : NaN;
}
export function answerResult(q, response) {
  if (!q.answer || !questions.slice(0, 4).includes(q.type)) return null;
  if (q.type === "Numeric answer") {
    const key = numericValue(q.answer),
      entered = numericValue(response);
    return (
      Math.abs(key - entered) <=
      (q.tolerance ?? 0) + Number.EPSILON * Math.abs(key) * 4
    );
  }
  return response?.trim().toLowerCase() === q.answer.trim().toLowerCase();
}
export function grade(qs, answers, pass) {
  const results = qs.map((q) => answerResult(q, answers[q.id]));
  if (!results.length || results.includes(null)) return { status: "Submitted" };
  const score = Math.round((100 * results.filter(Boolean).length) / qs.length);
  return { score, status: score >= pass ? "Passed" : "Failed" };
}
export function normalize(url) {
  const u = new URL(url);
  if (!["http:", "https:"].includes(u.protocol))
    throw Error("Expected HTTP(S) URL");
  return u.href;
}
export function bundle(d, t, id) {
  const result = Object.fromEntries(tables.map((k) => [k, []]));
  if (t === "backup")
    return {
      ...Object.fromEntries(tables.map((k) => [k, d[k]])),
      prefs: d.prefs,
    };
  function include(k, x, deep = false) {
    if (!x) return;
    if (!result[k].includes(x)) {
      result[k].push(x);
      for (const target of tables.filter(
        (key) => key !== "progress" && key !== "links",
      ))
        if (x[singular(target)])
          include(target, find(d, target, x[singular(target)]));
      if (k === "courses")
        for (const req of x.requires || [])
          include("courses", find(d, "courses", req));
      if (k === "progress") include("resources", find(d, "resources", x.id));
      if (k === "assessments")
        for (const q of d.questions.filter((y) => y.assessment === x.id))
          include("questions", q);
    }
    if (deep)
      for (const child of [...hierarchy, "links", "assessments"])
        for (const y of d[child].filter((y) => y[singular(k)] === x.id))
          include(child, y, true);
  }
  for (const x of d[t].filter((x) => !id || x.id === id)) include(t, x, true);
  if (t === "progress") {
    for (const l of d.lessons) include("lessons", l, true);
    for (const a of d.attempts) include("attempts", a);
  }
  return result;
}
export async function download(d, t, id) {
  const data = bundle(d, t, id);
  data.documents = {};
  for (const r of data.resources)
    if (r.url.startsWith("pdf:")) {
      const res = await fetch("/api/pdf/" + r.url.slice(4));
      if (!res.ok) throw Error("Missing PDF");
      data.documents[r.url.slice(4)] = await encode(await res.blob());
    }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(
      [JSON.stringify({ ...data, format: "hub-1", scope: t }, null, 2)],
      { type: "application/json" },
    ),
  );
  a.download = "hub-" + t + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function encode(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
export function parseImport(file, text) {
  if (!file.name.endsWith(".csv")) return JSON.parse(text);
  const rows = Papa.parse(text, { header: true, skipEmptyLines: "greedy" });
  if (rows.errors.length) throw Error(rows.errors[0].message);
  return rows.data;
}
export function merge(d, input) {
  if (Array.isArray(input)) {
    if (!input.length) throw Error("No rows");
    let added = 0;
    input.forEach((r, i) => {
      if (!r.title?.trim() || !r.url)
        throw Error("Row " + (i + 1) + ": title and URL required");
      const url = normalize(r.url);
      let resource = d.resources.find((x) => normalizeSafe(x.url) === url);
      if (!resource) {
        resource = { ...r, id: uid(), url, type: r.type || "Article" };
        delete resource.lesson;
        d.resources.push(resource);
        added++;
      }
      if (
        r.lesson &&
        !d.links.some(
          (x) => x.lesson === r.lesson && x.resource === resource.id,
        )
      ) {
        if (!find(d, "lessons", r.lesson))
          throw Error("Unknown lesson ID at row " + (i + 1));
        d.links.push({ id: uid(), lesson: r.lesson, resource: resource.id });
        added++;
      }
    });
    if (!added) throw Error("All records already exist");
    return;
  }
  if (
    !input ||
    input.format !== "hub-1" ||
    tables.some((k) => !Array.isArray(input[k]))
  )
    throw Error("Use a Hub export or resource array");
  d.documents = input.documents || {};
  if (input.scope === "backup") {
    for (const k of tables) d[k] = input[k];
    d.prefs = input.prefs;
    d.rotate = true;
    return;
  }
  const aliases = new Map();
  for (const r of input.resources) {
    const same = d.resources.find(
      (x) => normalizeSafe(x.url) === normalizeSafe(r.url),
    );
    if (same) aliases.set(r.id, same.id);
    else if (find(d, "resources", r.id)) throw Error("Resource ID conflict");
    else d.resources.push(r);
  }
  for (const k of tables.filter((k) => k !== "resources"))
    for (const x of input[k]) {
      if (x.resource) x.resource = aliases.get(x.resource) || x.resource;
      if (k === "progress") x.id = aliases.get(x.id) || x.id;
      const old = find(d, k, x.id);
      if (old) {
        if (k === "progress") Object.assign(old, x);
        if (input.scope === "progress" && k === "lessons")
          Object.assign(old, {
            started: x.started,
            done: x.done,
            sectionPercent: x.sectionPercent,
          });
        continue;
      }
      if (
        k === "links" &&
        d.links.some((a) => a.lesson === x.lesson && a.resource === x.resource)
      )
        continue;
      d[k].push(x);
    }
}
export function normalizeSafe(url) {
  return url.startsWith("pdf:") ? url : normalize(url);
}

export function courseTests(d, course) {
  return d.assessments.filter(
    (a) =>
      a.course === course.id ||
      (a.module && find(d, "modules", a.module)?.course === course.id),
  );
}

export function courseStep(d, c) {
  const pending = lessons(d, "courses", c).filter(
    (l) => !l.optional && percent(d, "lessons", l) < 100,
  );
  const lesson =
    pending.find((l) => l.id === d.prefs?.lastLesson) || pending[0];
  if (lesson)
    return {
      table: "lessons",
      item: lesson,
      label:
        status(d, "lessons", lesson) === "In progress"
          ? "Resume lesson"
          : "Open lesson",
    };
  const test = courseTests(d, c).find(
    (a) => status(d, "assessments", a) !== "Passed",
  );
  if (test)
    return {
      table: "assessments",
      item: test,
      label:
        {
          "In progress": "Resume assessment",
          Submitted: "Grade submission",
          Failed: "Retry assessment",
        }[status(d, "assessments", test)] || "Open assessment",
    };
  return {
    table: "courses",
    item: c,
    label: c.reviewed ? "View results" : "Review objective",
    objective: true,
  };
}
