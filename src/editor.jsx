import React, { useState, useRef } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  fields,
  uid,
  find,
  hierarchy,
  singular,
  kinds,
  questions,
  normalizeSafe,
  numericValue,
  encode,
  path,
} from "./model";
export async function api(route, body) {
  const response = await fetch(
    "/api/" + route,
    body
      ? {
          method: route === "state" ? "PUT" : "POST",
          headers: { "Content-Type": "application/json", "X-Hub": "1" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const result = await response.json();
  if (!response.ok) {
    const error = Error(
      typeof result.detail === "string" ? result.detail : "Invalid input",
    );
    error.status = response.status;
    throw error;
  }
  return result;
}
export default function Editor({ d, t, item, close, commit }) {
  const [r, set] = useState({
    type: t === "assessments" ? questions[0] : kinds[0],
    pass: 80,
    ...item,
  });
  const [qs, setQs] = useState(
    d.questions.filter((q) => q.assessment === item.id),
  );
  const [error, report] = useState(""),
    [busy, wait] = useState(false);
  const [assoc, attach] = useState(
    d.links.filter((l) => l.resource === item.id),
  );
  const [file, setFile] = useState();
  const last = useRef("");
  const field = (k, label, opts, required = false, type = "text") => {
    const props = {
      value: r[k] ?? "",
      required,
      onChange: (e) =>
        set({
          ...r,
          [k]: type === "number" ? Number(e.target.value) : e.target.value,
        }),
    };
    return (
      <label>
        {label}
        {opts ? (
          <select {...props}>
            <option value="">Choose…</option>
            {opts.map((o) => (
              <option key={o.id || o} value={o.id || o}>
                {o.title || o}
              </option>
            ))}
          </select>
        ) : type === "area" ? (
          <textarea {...props} />
        ) : (
          <input type={type} {...props} min="0" max="100" />
        )}
      </label>
    );
  };
  const choices = (k) =>
    d[k].map((x) => ({
      id: x.id,
      title: Object.values(path(d, k, x))
        .map((v) => v.title)
        .join(" / "),
    }));
  const checkList = (label, key, options) => (
    <details>
      <summary>
        {label} ({r[key]?.length || 0})
      </summary>
      {options.map((o) => (
        <label key={o.id}>
          <input
            type="checkbox"
            checked={r[key]?.includes(o.id) || false}
            onChange={(e) =>
              set({
                ...r,
                [key]: e.target.checked
                  ? [...(r[key] || []), o.id]
                  : r[key].filter((v) => v !== o.id),
              })
            }
          />
          {o.title}
        </label>
      ))}
    </details>
  );
  async function lookup() {
    if (!r.url || r.url.startsWith("pdf:")) return;
    last.current = r.url;
    wait(true);
    report("");
    try {
      const info = await api("metadata", { url: r.url });
      set((old) =>
        old.url !== r.url
          ? old
          : {
              ...old,
              ...Object.fromEntries(
                Object.entries(info).filter(
                  ([k, v]) => v && (!old[k] || k === "type"),
                ),
              ),
            },
      );
    } catch (e) {
      report(e.message);
    } finally {
      wait(false);
    }
  }
  const prev = hierarchy[hierarchy.indexOf(t) - 1];
  async function submit(e) {
    e.preventDefault();
    wait(true);
    report("");
    try {
      let row = { ...r, id: r.id || uid() };
      if (t === "courses") row.enrolled = !!row.enrolled;
      if (t !== "assessments") delete row.pass;
      if (!["assessments", "resources"].includes(t)) delete row.type;
      let docs = {};
      if (t === "resources") {
        if (file) {
          let hash = Array.from(
            new Uint8Array(
              await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
            ),
          )
            .map((v) => v.toString(16).padStart(2, "0"))
            .join("");
          docs[hash] = await encode(file);
          row.url = "pdf:" + hash;
          row.type = "PDF";
        }
        row.url = normalizeSafe(row.url);
        const duplicate = d.resources.find(
          (x) => x.id !== row.id && normalizeSafe(x.url) === row.url,
        );
        if (duplicate)
          throw Error(
            "Already saved as " +
              duplicate.title +
              ". Edit its lesson links in Course Library.",
          );
      }
      if (t === "bookmarks")
        row.tags = [
          ...new Set(
            (typeof r.tags === "string" ? r.tags.split(",") : r.tags || [])
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ];
      if (t === "assessments" && !qs.length && !r.url && !r.instructions)
        throw Error("Add instructions, questions or an exam URL");
      if (
        t === "assessments" &&
        qs.some(
          (q) =>
            q.type === "Numeric answer" &&
            !Number.isFinite(numericValue(q.answer)),
        )
      )
        throw Error("Numeric answer keys must be a finite number or fraction.");
      await commit((data) => {
        data.documents = docs;
        if (t === "resources")
          data.links = [
            ...data.links.filter((l) => l.resource !== row.id),
            ...assoc.map((l) => ({ ...l, resource: row.id })),
          ];
        if (t === "assessments")
          data.questions = [
            ...data.questions.filter((q) => q.assessment !== row.id),
            ...qs.map((q) => ({ ...q, assessment: row.id })),
          ];
        if (item.id) data[t] = data[t].map((o) => (o.id === row.id ? row : o));
        else data[t].push(row);
      });
      close();
    } catch (err) {
      report(err.message);
    } finally {
      wait(false);
    }
  }
  const target = ["semester", "course", "module"].find((k) => r[k]);
  return (
    <dialog
      open
      aria-label={fields[t]}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <form onSubmit={submit}>
        <h2>
          {item.id ? "Edit" : "Add"} {fields[t]}
        </h2>
        {t === "resources" && (
          <>
            <label>
              Local PDF
              <input
                type="file"
                accept=".pdf"
                onChange={(e) => {
                  let f = e.target.files[0];
                  setFile(f);
                  if (f) set({ ...r, title: r.title || f.name, type: "PDF" });
                }}
              />
            </label>
            {!file && !r.url?.startsWith("pdf:") && (
              <>
                <label>
                  Original URL
                  <input
                    required
                    type="url"
                    value={r.url || ""}
                    onChange={(e) => set({ ...r, url: e.target.value })}
                    onBlur={() => {
                      if (d.prefs.metadata !== false && last.current !== r.url)
                        lookup();
                    }}
                  />
                </label>
                <button type="button" disabled={busy} onClick={lookup}>
                  Fetch metadata
                </button>
              </>
            )}
            {field("type", "Resource type", kinds, true)}
          </>
        )}
        {t !== "bookmarks" && field("title", "Title", null, true)}
        {t === "lessons" && field("focus", "Study focus")}
        {prev && field(singular(prev), fields[prev], choices(prev), true)}
        {hierarchy.includes(t) &&
          field("description", "Overview", null, false, "area")}
        {["programs", "courses", "resources", "assessments"].includes(t) &&
          field("duration", "Estimated duration")}
        {["courses", "resources"].includes(t) && (
          <>
            {field("institution", "Institution")}
            {field("instructor", "Instructor")}
            {field("thumbnail", "Thumbnail URL", null, false, "url")}
            {field("subject", "Subject")}
          </>
        )}
        {["courses", "lessons"].includes(t) && (
          <label>
            <input
              type="checkbox"
              checked={!!r.optional}
              onChange={(e) => set({ ...r, optional: e.target.checked })}
            />
            Elective / optional
          </label>
        )}
        {t === "courses" && (
          <>
            {field("objectives", "Learning objectives", null, false, "area")}
            {field("requirements", "Assessment requirements")}
            {checkList(
              "Prerequisites",
              "requires",
              choices("courses").filter((x) => x.id !== r.id),
            )}
          </>
        )}
        {t === "resources" && (
          <>
            {field("description", "Description", null, false, "area")}
            <label>
              Link to a lesson
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value)
                    attach([...assoc, { id: uid(), lesson: e.target.value }]);
                }}
              >
                <option value="">Choose a lesson…</option>
                {choices("lessons")
                  .filter((x) => !assoc.some((a) => a.lesson === x.id))
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
              </select>
            </label>
            {assoc.map((l) => (
              <div className="row" key={l.id}>
                {find(d, "lessons", l.lesson)?.title}
                <label>
                  <input
                    type="checkbox"
                    checked={!!l.optional}
                    onChange={(e) =>
                      attach(
                        assoc.map((a) =>
                          a === l ? { ...l, optional: e.target.checked } : a,
                        ),
                      )
                    }
                  />
                  Supplementary
                </label>
                <button
                  type="button"
                  onClick={() => attach(assoc.filter((a) => a !== l))}
                >
                  Unlink
                </button>
              </div>
            ))}
          </>
        )}
        {t === "bookmarks" && (
          <>
            {field("folder", "Folder")}
            {field("tags", "Tags, comma separated")}
          </>
        )}
        {t === "assessments" && (
          <>
            <label>
              Assess
              <select
                required
                value={target ? target + ":" + r[target] : ""}
                onChange={(e) => {
                  let [k, ...rest] = e.target.value.split(":");
                  set({
                    ...r,
                    semester: null,
                    module: null,
                    course: null,
                    [k]: rest.join(":"),
                  });
                }}
              >
                <option value="">Select level…</option>
                {["semesters", "courses", "modules"].map((k) => (
                  <optgroup key={k} label={fields[k]}>
                    {choices(k).map((o) => (
                      <option key={o.id} value={singular(k) + ":" + o.id}>
                        {o.title}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {field("type", "Assessment type", questions, true)}
            {field("instructions", "Instructions", null, false, "area")}
            {field("pass", "Passing score (%)", null, true, "number")}
            {field("due", "Due date", null, false, "date")}
            {field("url", "External exam", null, false, "url")}
            {qs.map((q, i) => {
              const update = (changes) =>
                setQs(qs.map((x) => (x === q ? { ...q, ...changes } : x)));
              return (
                <section className="panel" key={q.id}>
                  <div className="row">
                    Question {i + 1}
                    <button
                      type="button"
                      onClick={() => setQs(qs.filter((x) => x !== q))}
                    >
                      Remove
                    </button>
                  </div>
                  <select
                    aria-label="Question type"
                    value={q.type}
                    onChange={(e) =>
                      update({
                        type: e.target.value,
                        answer: "",
                        options:
                          e.target.value === questions[1]
                            ? ["True", "False"]
                            : [],
                      })
                    }
                  >
                    {questions.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                  <label>
                    Prompt
                    <textarea
                      required
                      value={q.title}
                      onChange={(e) => update({ title: e.target.value })}
                    />
                  </label>
                  {q.type === questions[0] && (
                    <label>
                      Choices, one per line
                      <textarea
                        required
                        value={q.options.join("\n")}
                        onChange={(e) =>
                          update({ options: e.target.value.split("\n") })
                        }
                      />
                    </label>
                  )}
                  <label>
                    Answer key or grading notes
                    <input
                      required={
                        questions.indexOf(q.type) < 2 ||
                        q.type === "Numeric answer"
                      }
                      value={q.answer || ""}
                      onChange={(e) => update({ answer: e.target.value })}
                    />
                  </label>
                  {q.type === "Numeric answer" && (
                    <label>
                      Absolute tolerance (0 for exact answers)
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={q.tolerance ?? 0}
                        onChange={(e) =>
                          update({ tolerance: Number(e.target.value) })
                        }
                      />
                    </label>
                  )}
                </section>
              );
            })}
            <button
              type="button"
              onClick={() =>
                setQs([
                  ...qs,
                  {
                    id: uid(),
                    type: r.type,
                    title: "",
                    options: r.type === questions[1] ? ["True", "False"] : [],
                  },
                ])
              }
            >
              Add question
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button className="primary" disabled={busy}>
            {busy ? "Working…" : "Save"}
          </button>
          <button type="button" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
