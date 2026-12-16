import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  LayoutDashboard,
  Layers,
  LibraryBig,
  ClipboardCheck,
  Bookmark,
  Settings,
  PlayCircle,
  BookOpen,
  FileText,
  CircleCheck,
  Clock,
  Circle,
  Search,
  Plus,
  Pencil,
  Trash2,
  Upload,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  ExternalLink,
  Puzzle,
  Grid2X2,
  List,
  Funnel,
  ChevronDown,
  ArrowLeft,
  ChevronRight,
  GraduationCap,
  MoveUp,
  MoveDown,
  X,
  ArrowRight,
} from "lucide-react";
import "@fontsource-variable/inter";
import "./style.css";
import Editor, { api } from "./editor";
import Viewer, { youtube } from "./viewer";
import {
  fields,
  kinds,
  uid,
  path,
  hierarchy,
  singular,
  lessons,
  materials,
  find,
  status,
  percent,
  enrolled,
  meaningfulProgress,
  resourceTrackingAllowed,
  remove,
  grade,
  answerResult,
  courseStep,
  courseTests,
  download,
  merge,
  parseImport,
  tables,
} from "./model";
const navigation = {
  Dashboard: LayoutDashboard,
  "My Curriculum": Layers,
  "Course Library": LibraryBig,
  Assessments: ClipboardCheck,
  Bookmarks: Bookmark,
  Settings,
};
const pages = [
  "home",
  "programs",
  "resources",
  "assessments",
  "bookmarks",
  "settings",
];
const href = (...parts) => "#" + parts.map(encodeURIComponent).join("/");
const go = (...parts) => (location.hash = href(...parts));
function Icon({ icon: I, label, onClick, active }) {
  return (
    <button
      className={"icon " + (active ? "active" : "")}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <I size={18} />
    </button>
  );
}
function Cover({ item, type }) {
  const [failed, set] = useState(false);
  const id = item.url && youtube(item.url);
  const img =
    item.thumbnail || (id && "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg");
  const I =
    item.type === "Video lecture"
      ? PlayCircle
      : type === "courses"
        ? GraduationCap
        : item.type === "Textbook"
          ? BookOpen
          : FileText;
  return (
    <div className={"cover tone" + (item.id.charCodeAt(0) % 4)}>
      {img && !failed ? (
        <img
          alt=""
          src={img}
          referrerPolicy="no-referrer"
          onError={() => set(true)}
        />
      ) : (
        <I size={48} strokeWidth={1.5} />
      )}
    </div>
  );
}
function Hub() {
  const [d, set] = useState(),
    [error, report] = useState(""),
    [route, navigate] = useState(location.hash),
    [modal, edit] = useState(),
    [drawer, open] = useState(false),
    [collapsed, collapse] = useState(localStorage.nav === "true"),
    [query, search] = useState(""),
    [filters, filter] = useState({}),
    [expanded, expand] = useState(false),
    [view, display] = useState(""),
    [semester, choose] = useState(""),
    [manage, setManage] = useState(false),
    [hidden, hide] = useState(false),
    [question, index] = useState(0),
    [loading, wait] = useState(false);
  const current = useRef(),
    queue = useRef(Promise.resolve()),
    drag = useRef();
  const [page = "home", id, rid] = route
    .slice(1)
    .split("/")
    .map((v) => {
      try {
        return decodeURIComponent(v);
      } catch {
        return "";
      }
    });
  const install = (data) => {
    if (current.current && data.version < current.current.version) return;
    current.current = data;
    set(data);
  };
  const warn = (e) => report(e.message || String(e));
  function commit(change) {
    const work = queue.current.then(async () => {
      const next = structuredClone(current.current);
      await change(next);
      install(await api("state", next));
    });
    queue.current = work.catch(async (e) => {
      warn(e);
      if (e.status === 409) {
        try {
          install(await api("state"));
        } catch (reloadError) {
          warn(reloadError);
        }
      }
    });
    return work;
  }
  useEffect(() => {
    const load = () =>
      queue.current
        .then(async () => {
          const next = await api("state");
          if (!current.current || next.version > current.current.version)
            install(next);
        })
        .catch(warn);
    load();
    const refresh = () => {
      if (!document.hidden) load();
    };
    const timer = setInterval(refresh, 5000);
    const hash = () => {
      navigate(location.hash);
      open(false);
      search("");
      filter({});
      choose("");
      setManage(false);
      index(0);
      edit(null);
      scrollTo(0, 0);
    };
    addEventListener("hashchange", hash);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      removeEventListener("hashchange", hash);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const prefs = d?.prefs || {};
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme || "light";
    document.documentElement.style.fontSize = (prefs.font || 18) + "px";
  }, [prefs.theme, prefs.font]);
  const target =
    fields[page] &&
    page !== "bookmarks" &&
    d?.[page]?.find?.((x) => x.id === id);
  const lesson = page === "lessons" ? target : undefined;
  const resource =
    page === "resources"
      ? target
      : lesson &&
        (materials(d, id).find((r) => r.id === rid) || materials(d, id)[0]);
  const savedRecord = (resource && find(d, "progress", resource.id)) || {};
  const scoped = !!resource && lesson?.scopedResource === resource.id;
  const record = scoped
    ? {
        ...savedRecord,
        percent: lesson.sectionPercent || 0,
        started: lesson.started,
        page: undefined,
        position: undefined,
        seconds: undefined,
      }
    : savedRecord;
  const trackingAllowed =
    d &&
    (lesson
      ? enrolled(d, "lessons", lesson)
      : resource && resourceTrackingAllowed(d, resource.id));
  const updateProgress = (changes) => {
    if (!trackingAllowed) return Promise.resolve();
    const work = queue.current.then(async () => {
      install(
        await api("progress", {
          resource: resource?.id,
          lesson: lesson?.id,
          changes,
        }),
      );
    });
    queue.current = work.catch(warn);
    return work.catch(() => {});
  };
  if (!d)
    return (
      <div className="loading">
        {error || "Loading your courses…"}
        <div />
      </div>
    );
  const setPref = (changes) => commit((n) => Object.assign(n.prefs, changes));
  const add = (t, item = {}) => edit({ t, item });
  const btn = (t, x = {}) => (
    <button className="primary" onClick={() => add(t, x)}>
      <Plus />
      Add {fields[t]}
    </button>
  );
  const crumbs = (t, x) => (
    <div className="crumbs">
      {Object.entries(path(d, t, x))
        .filter(([k]) => k !== t)
        .map(([k, v]) => (
          <a key={k} href={href(k, v.id)}>
            {v.title} ›{" "}
          </a>
        ))}
    </div>
  );
  function star(t, x) {
    const b = d.bookmarks.find((o) => o[singular(t)] === x.id);
    return (
      <Icon
        icon={Bookmark}
        label={b ? "Edit bookmark" : "Bookmark"}
        active={!!b}
        onClick={() => add("bookmarks", b || { [singular(t)]: x.id })}
      />
    );
  }
  function controls(t, x) {
    return (
      <div className="row tools">
        {["courses", "resources", "assessments", "lessons"].includes(t) &&
          star(t, x)}
        <Icon icon={Pencil} label="Edit" onClick={() => add(t, x)} />
        {["programs", "courses", "assessments", "resources"].includes(t) && (
          <Icon
            icon={Download}
            label="Export JSON"
            onClick={() => download(d, t, x.id).catch(warn)}
          />
        )}
        <Icon
          icon={Trash2}
          label="Delete"
          onClick={() => {
            if (
              confirm(
                "Delete " +
                  (x.title || "this bookmark") +
                  " and dependent records including attempts?",
              )
            )
              commit((n) => remove(n, t, x.id)).then(() => {
                if (x.id === id) go("home");
              });
          }}
        />
      </div>
    );
  }
  function progress(t, x) {
    const p = percent(d, t, x);
    return (
      <div className="meter">
        <progress max="100" value={p} />
        <strong>{p}%</strong>
      </div>
    );
  }
  function badge(t, x) {
    const s = status(d, t, x);
    const I = ["Passed", "Completed"].includes(s)
      ? CircleCheck
      : s === "Not started"
        ? Circle
        : Clock;
    return (
      <span className={"state " + s.split(" ")[0]}>
        <I size={16} />
        {s}
      </span>
    );
  }
  function enrollmentButton(c, primary = false) {
    return (
      <button
        className={primary && !c.enrolled ? "primary" : "button"}
        onClick={() => {
          const joining = !c.enrolled;
          commit((n) => {
            find(n, "courses", c.id).enrolled = joining;
          })
            .then(() => {
              if (joining)
                location.hash = nextAction(
                  current.current,
                  find(current.current, "courses", c.id),
                ).url;
            })
            .catch(() => {});
        }}
      >
        {c.enrolled ? "Unenroll" : "Enroll"}
      </button>
    );
  }
  function nextAction(data, c) {
    const step = courseStep(data, c);
    return {
      ...step,
      url: href(
        step.table,
        step.item.id,
        ...(step.objective ? ["objective"] : []),
      ),
    };
  }
  function resume(c) {
    const list = lessons(d, "courses", c);
    const needed = list.filter(
      (l) => !l.optional && percent(d, "lessons", l) < 100,
    );
    const l =
      needed.find((l) => l.id === prefs.lastLesson) || needed[0] || list[0];
    const pending =
      l &&
      d.links
        .filter((a) => a.lesson === l.id && !a.optional)
        .map((a) => find(d, "resources", a.resource))
        .filter((v) => percent(d, "resources", v) < 100);
    const r = pending?.sort(
      (a, b) =>
        (find(d, "progress", b.id)?.last || 0) -
        (find(d, "progress", a.id)?.last || 0),
    )[0];
    return {
      l,
      url: l ? href("lessons", l.id, r?.id || "") : href("courses", c.id),
    };
  }
  function card(t, x) {
    const course = t === "courses",
      res = t === "resources",
      exam = t === "assessments";
    const p = path(d, t, x),
      next = course && resume(x);
    const ids = res
      ? d.links
          .filter((l) => l.resource === x.id)
          .map((l) => path(d, "lessons", find(d, "lessons", l.lesson)))
      : [];
    return (
      <article className={"card " + t} key={t + x.id}>
        {(course || res) && (
          <a aria-label={"View " + x.title} href={href(t, x.id)}>
            <Cover item={x} type={t} />
          </a>
        )}
        <div className="inner">
          <small>
            {[
              course ? p.programs?.title : x.institution || p.programs?.title,
              !exam && x.type,
              x.duration,
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
          <h3>
            <a href={href(t, x.id)}>{x.title}</a>
          </h3>
          {course && (
            <small>
              {x.enrolled && nextAction(d, x).table !== "lessons"
                ? "Required materials"
                : next.l?.focus || next.l?.title || "Open course plan"}
            </small>
          )}
          {res && ids.length > 0 && (
            <small>
              {ids
                .map((v) => v.courses.title + " / " + v.modules.title)
                .join(", ")}
            </small>
          )}
          {t === "programs" && <p>{x.description}</p>}
          {course && <small>Material progress</small>}
          {t === "programs" && <small>Course and exam completion</small>}
          {exam ? x.due && <small>Due {x.due}</small> : progress(t, x)}
          {(course || res || exam || t === "lessons") && badge(t, x)}
          <div className="row bottom">
            {controls(t, x)}
            {course && !x.enrolled && enrollmentButton(x, true)}
            <a
              className="button"
              href={course && x.enrolled ? nextAction(d, x).url : href(t, x.id)}
            >
              {course
                ? !x.enrolled
                  ? "Preview"
                  : nextAction(d, x).label
                : exam
                  ? status(d, t, x) === "In progress"
                    ? "Resume"
                    : "Open assessment"
                  : "Open"}
              <ChevronRight />
            </a>
          </div>
        </div>
      </article>
    );
  }
  const grid = (t, items, list = false) =>
    items.length ? (
      <div className={list ? "stack compact" : "grid"}>
        {items.map((x) => card(t, x))}
      </div>
    ) : (
      <p className="empty">No {fields[t].toLowerCase()}s here yet.</p>
    );
  function header(title, action) {
    return (
      <div className="row between">
        <h1>{title}</h1>
        {action}
      </div>
    );
  }
  function dashboard() {
    const active = d.courses.filter((c) => c.enrolled);
    const unfinished = active.find(
      (c) => status(d, "courses", c) !== "Completed",
    );
    const activeLessons = d.lessons.filter((l) => enrolled(d, "lessons", l));
    const recent = d.progress
      .filter(
        (p) =>
          meaningfulProgress(p) &&
          p.percent < 100 &&
          resourceTrackingAllowed(d, p.id),
      )
      .sort((a, b) => b.last - a.last)[0];
    const linked =
      recent &&
      d.links.filter(
        (l) =>
          l.resource === recent.id &&
          activeLessons.some((item) => item.id === l.lesson),
      );
    const link =
      linked &&
      (linked.find((l) => l.lesson === prefs.lastLesson) || linked[0]);
    const first = active.find(
      (c) => percent(d, "courses", c) < 100 && lessons(d, "courses", c).length,
    );
    const saved = activeLessons.find(
      (l) => l.id === prefs.lastLesson && !l.optional,
    );
    const savedCourse = saved && path(d, "lessons", saved).courses;
    const focus =
      savedCourse && status(d, "courses", savedCourse) !== "Completed"
        ? savedCourse
        : unfinished;
    const action = focus && nextAction(d, focus);
    const next = link
      ? find(d, "lessons", link.lesson)
      : !recent && first
        ? resume(first).l
        : null;
    const r = recent
      ? find(d, "resources", recent.id)
      : next &&
        materials(d, next.id).find((v) => percent(d, "resources", v) < 100);
    const c = next && path(d, "lessons", next).courses;
    const pending = d.assessments
      .filter((a) => {
        const p = path(d, "assessments", a);
        return (
          status(d, "assessments", a) !== "Passed" &&
          (p.courses?.enrolled ||
            (!p.courses && active.some((c) => c.semester === p.semesters?.id)))
        );
      })
      .sort((a, b) => (a.due || "z").localeCompare(b.due || "z"));
    return (
      <>
        {header("Dashboard", btn("resources"))}
        <h2>Continue learning</h2>
        {action && (!recent || link) ? (
          <div className="panel">
            <small>{focus.title}</small>
            <h3>{action.item.focus || action.item.title}</h3>
            <a className="primary button" href={action.url}>
              {action.label} <ArrowRight />
            </a>
          </div>
        ) : r ? (
          <div className="continue panel">
            <Cover item={r} />
            <div className="inner">
              <small>
                {c?.title || r.institution} · {r.type}
              </small>
              <h2>{r.title}</h2>
              {progress("resources", r)}
              <a
                className="primary button"
                href={
                  next
                    ? href("lessons", next.id, r.id)
                    : href("resources", r.id)
                }
              >
                <PlayCircle />
                Continue learning
              </a>
            </div>
          </div>
        ) : (
          <a className="button" href="#programs">
            Choose curriculum
          </a>
        )}
        <h2>Active curricula</h2>
        {grid(
          "programs",
          d.programs.filter((p) =>
            active.some((c) => path(d, "courses", c).programs.id === p.id),
          ),
        )}
        <a href="#programs">Browse all curricula</a>
        <h2>Enrolled courses</h2>
        {grid("courses", active.slice(0, 6))}
        {active.length > 6 && <a href="#courses">All enrolled courses →</a>}
        <h2>Upcoming assessments</h2>
        {grid("assessments", pending.slice(0, 3))}
        <h2>Recently added resources</h2>
        {grid("resources", d.resources.slice(-3).reverse())}
      </>
    );
  }
  function tree(t, parent) {
    const list = d[t].filter(
      (x) => x[singular(hierarchy[hierarchy.indexOf(t) - 1])] === parent.id,
    );
    function move(a, b) {
      if (!list.some((o) => o.id === a) || !list.some((o) => o.id === b))
        return;
      commit((n) => {
        const all = n[t],
          to = all.findIndex((o) => o.id === b);
        all.splice(
          to,
          0,
          all.splice(
            all.findIndex((o) => o.id === a),
            1,
          )[0],
        );
      });
    }
    return (
      <div className="tree">
        {list.map((x, i) => (
          <details
            key={x.id}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              move(drag.current, x.id);
            }}
          >
            <summary
              draggable
              onDragStart={(e) => {
                drag.current = x.id;
                e.dataTransfer.setData("text/plain", x.id);
              }}
            >
              <ChevronDown />
              {x.title} {x.optional ? "· Elective" : ""}
              {t === "lessons" ? badge(t, x) : progress(t, x)}
              {t === "courses" && badge(t, x)}
            </summary>
            <div className="row">
              <a href={href(t, x.id)}>Open {fields[t]}</a>
              {t === "courses" && enrollmentButton(x)}
              {i > 0 && (
                <Icon
                  icon={MoveUp}
                  label="Move up"
                  onClick={() => move(x.id, list[i - 1].id)}
                />
              )}
              {i < list.length - 1 && (
                <Icon
                  icon={MoveDown}
                  label="Move down"
                  onClick={() => move(x.id, list[i + 1].id)}
                />
              )}
              {controls(t, x)}
            </div>
            {x.requires?.length > 0 && (
              <p>
                Prerequisites ·{" "}
                {x.requires.map((v) => find(d, "courses", v).title).join(", ")}
              </p>
            )}
            {t !== "lessons" && tree(hierarchy[hierarchy.indexOf(t) + 1], x)}
          </details>
        ))}
        {btn(t, { [singular(hierarchy[hierarchy.indexOf(t) - 1])]: parent.id })}
      </div>
    );
  }
  function examLinks(items) {
    return items.map((a) => (
      <a key={a.id} className="path-line" href={href("assessments", a.id)}>
        <span>{a.title}</span>
        <span>
          {a.duration} {badge("assessments", a)}
        </span>
        <ChevronRight />
      </a>
    ));
  }
  function week(c) {
    const step = nextAction(d, c);

    return (
      <section key={c.id} className="panel study-week">
        <div className="row between">
          <h3>
            <a href={href("courses", c.id)}>{c.title}</a>
          </h3>
          {c.enrolled ? (
            <a className="button primary" href={step.url}>
              {step.label} <ArrowRight />
            </a>
          ) : (
            enrollmentButton(c, true)
          )}
        </div>
        <a className="path-line" href={href("courses", c.id)}>
          <span>
            {c.duration && c.duration + " · "}Materials ·{" "}
            {lessons(d, "courses", c).filter((l) => !l.optional).length}{" "}
            required
          </span>
          {badge("courses", c)}
          <ChevronRight />
        </a>
        {examLinks(courseTests(d, c))}
        {c.objectives && (
          <a className="path-line" href={href("courses", c.id, "objective")}>
            <span>Review objective</span>
            {c.reviewed && <CircleCheck />}
            <ChevronRight />
          </a>
        )}
      </section>
    );
  }
  function term(s) {
    return (
      <section key={s.id}>
        {page === "programs" && (
          <h2>
            <a href={href("semesters", s.id)}>
              {s.title} <ArrowRight />
            </a>
          </h2>
        )}
        {d.courses.filter((c) => c.semester === s.id).map(week)}
        {examLinks(d.assessments.filter((a) => a.semester === s.id))}
      </section>
    );
  }
  function objective(c) {
    const cs = d.courses.filter(
      (v) =>
        path(d, "courses", v).programs.id === path(d, "courses", c).programs.id,
    );
    const after = cs[cs.indexOf(c) + 1];
    const step = nextAction(d, c);
    return (
      <section className="panel">
        <h2>Review objective</h2>
        <p>{c.objectives || c.description}</p>
        {step.objective ? (
          <div className="row">
            {c.enrolled && (
              <button
                className="primary"
                onClick={() =>
                  commit((n) => {
                    find(n, "courses", c.id).reviewed = !c.reviewed;
                  })
                }
              >
                {c.reviewed ? "Reopen objective" : "Mark objective reviewed"}
              </button>
            )}
            {after && c.reviewed && (
              <a className="button" href={href("courses", after.id)}>
                Next course · {after.title}
                <ArrowRight />
              </a>
            )}
          </div>
        ) : (
          <p>
            <a className="button" href={step.url}>
              {step.label} <ArrowRight />
            </a>
          </p>
        )}
        <a href={href("semesters", c.semester)}>Back to semester</a>
      </section>
    );
  }
  function study(c, ls, tests) {
    const core = ls.filter((l) => !l.optional),
      extra = ls.filter((l) => l.optional);
    const row = (l) => (
      <a key={l.id} className="path-line" href={href("lessons", l.id)}>
        <span>
          {l.focus || l.title}
          {l.focus && (
            <small>
              {l.title}
              {l.duration && " · " + l.duration}
            </small>
          )}
        </span>
        {badge("lessons", l)}
        <ChevronRight />
      </a>
    );
    return (
      <>
        {!!core.length && (
          <>
            <h2>Study</h2>
            <div className="panel">{core.map(row)}</div>
          </>
        )}
        {!!tests.length && (
          <>
            <h2>Practice and assessments</h2>
            <div className="panel">{examLinks(tests)}</div>
          </>
        )}
        {c && (c.objectives || c.description) && objective(c)}
        {!!extra.length && (
          <>
            <h2>Optional resources</h2>
            <div className="panel">{extra.map(row)}</div>
          </>
        )}
      </>
    );
  }
  function detail() {
    const x = target,
      p = path(d, page, x),
      next = hierarchy[hierarchy.indexOf(page) + 1];
    const ls = lessons(d, page, x);
    const course = page === "courses" ? x : null;
    const step = course && nextAction(d, course);
    const assessments = d.assessments.filter(
      (a) => path(d, "assessments", a)[page]?.id === id,
    );
    return (
      <>
        {crumbs(page, x)}
        {header(x.title, controls(page, x))}
        <div className="panel">
          <p>
            {[
              course && x.demo ? null : x.institution,
              x.instructor,
              x.duration,
              page === "courses" ? (x.optional ? "Elective" : "Required") : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p>{x.description}</p>
          {x.objectives && (
            <p>
              <b>Learning objectives</b> · {x.objectives}
            </p>
          )}
          {x.requires?.length > 0 && (
            <p>
              Prerequisites ·{" "}
              {x.requires.map((v) => (
                <a key={v} href={href("courses", v)}>
                  {find(d, "courses", v).title}{" "}
                </a>
              ))}
            </p>
          )}
          {x.requirements && <p>{x.requirements}</p>}
          {course && (
            <div className="row between">
              <small>Required materials</small>
              <small>
                {
                  courseTests(d, course).filter(
                    (a) => status(d, "assessments", a) === "Passed",
                  ).length
                }{" "}
                / {courseTests(d, course).length} assessments passed
              </small>
            </div>
          )}
          {["programs", "semesters"].includes(page) && (
            <small>Completion · required courses and semester exams</small>
          )}
          {progress(page, x)}
          {course && (
            <div className="row">
              {badge("courses", x)}
              {course.enrolled && (
                <a className="button primary" href={step.url}>
                  {step.label}
                  <ArrowRight />
                </a>
              )}
              {enrollmentButton(x, true)}
            </div>
          )}
        </div>
        {course && rid === "objective" && objective(course)}
        <div className="row between">
          <h2>{course ? "Learning path" : "Syllabus"}</h2>
          <button onClick={() => setManage(!manage)}>
            {manage ? "Done editing" : "Manage syllabus"}
          </button>
        </div>
        {manage ? (
          <>
            {tree(next, x)}
            {page !== "programs" &&
              btn("assessments", { [singular(page)]: id })}
            {grid("assessments", assessments, true)}
          </>
        ) : page === "programs" ? (
          <>
            <div className="row">
              {d.semesters
                .filter((v) => v.program === id)
                .map((v, i) => (
                  <button
                    className={
                      (semester ? semester === v.id : i === 0) ? "active" : ""
                    }
                    key={v.id}
                    onClick={() => choose(v.id)}
                  >
                    {v.title}
                  </button>
                ))}
            </div>
            {d.semesters
              .filter((v) => v.program === id)
              .filter((v, i) => (semester ? v.id === semester : i === 0))
              .map(term)}
          </>
        ) : page === "semesters" ? (
          term(x)
        ) : (
          study(rid === "objective" ? null : course, ls, assessments)
        )}
      </>
    );
  }
  function workspace() {
    const r = resource,
      l = lesson;
    const course = l && path(d, page, l).courses;
    const list = l
      ? lessons(d, "courses", course).filter(
          (v) => !v.optional || v.id === l.id,
        )
      : [];
    const pos = list.indexOf(l);
    const url =
      scoped &&
      l.sectionPath &&
      r.url ===
        "https://ocw.mit.edu/courses/18-01sc-single-variable-calculus-fall-2010/" &&
      /^[a-z0-9.-]+$/.test(l.sectionPath)
        ? r.url + "pages/" + l.sectionPath + "/"
        : l?.focus &&
            r?.url === "https://tutorial.math.lamar.edu/" &&
            course?.id === "S0"
          ? "https://tutorial.math.lamar.edu/Classes/CalcI/CalcI.aspx"
          : r?.url.startsWith("pdf:")
            ? "/api/pdf/" + r.url.slice(4)
            : r?.url;
    return (
      <>
        {crumbs(page, target)}
        {header(target.title, controls(page, target))}
        {!trackingAllowed && (
          <div className="panel row between">
            <span>
              Preview mode. Enroll in{" "}
              {course ? "this course" : "an associated course"} to save
              progress.
            </span>
            {course && enrollmentButton(course, true)}
          </div>
        )}
        {l && (
          <button onClick={() => hide(!hidden)}>
            {hidden ? <PanelLeftOpen /> : <PanelLeftClose />}Lessons
          </button>
        )}
        <div className="workspace">
          {l && !hidden && (
            <div className="panel outline">
              {list.map((x) => (
                <a
                  className={l === x ? "active" : ""}
                  key={x.id}
                  href={href("lessons", x.id)}
                >
                  {x.focus || x.title}
                  {badge("lessons", x)}
                </a>
              ))}
            </div>
          )}
          <div className="content">
            {l && (
              <>
                <p>{l.focus || l.description}</p>
                {materials(d, l.id).length > 1 && (
                  <div className="row">
                    {materials(d, l.id).map((x) => (
                      <a
                        key={x.id}
                        className={"button " + (r === x ? "active" : "")}
                        href={href("lessons", l.id, x.id)}
                      >
                        {x.title}
                      </a>
                    ))}
                  </div>
                )}
                {!manage && (
                  <button onClick={() => setManage(true)}>
                    Attach material
                  </button>
                )}
                {manage && (
                  <select
                    aria-label="Attach material"
                    value=""
                    onChange={(e) => {
                      const resource = e.target.value;
                      if (resource)
                        commit((n) =>
                          n.links.push({ id: uid(), lesson: l.id, resource }),
                        );
                    }}
                  >
                    <option value="">Attach from library…</option>
                    {d.resources
                      .filter((x) => !materials(d, l.id).includes(x))
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.title}
                        </option>
                      ))}
                  </select>
                )}
              </>
            )}
            {r && (
              <div className="panel">
                <div className="row between">
                  <h2>{r.title}</h2>
                  {l && controls("resources", r)}
                </div>
                <small>
                  {[r.institution, r.instructor, r.duration, r.type]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {!l &&
                  d.links
                    .filter((a) => a.resource === r.id)
                    .map((a) => (
                      <p key={a.id}>
                        <a href={href("lessons", a.lesson, r.id)}>
                          {
                            path(d, "lessons", find(d, "lessons", a.lesson))
                              .courses.title
                          }{" "}
                          / {find(d, "lessons", a.lesson).title}
                        </a>
                      </p>
                    ))}
                <p>{r.description}</p>
                <Viewer
                  key={(l?.id || "") + "/" + r.id}
                  r={r}
                  p={record}
                  url={url}
                  save={updateProgress}
                />
                <a
                  className="button"
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink />
                  Open original
                </a>
                {!r.url.startsWith("pdf:") && (
                  <p className="tracking-note">
                    <Puzzle />{" "}
                    {prefs.extension
                      ? "External tracking enabled in settings. Pair the browser extension and allow this site, then play a registered video or save progress manually."
                      : "Track learning outside this app with the browser extension."}{" "}
                    <a href="#settings">Browser extension setup</a>
                  </p>
                )}
                {scoped ? (
                  <>
                    <p>
                      Mark this section here. Extension updates apply to the
                      whole resource.
                    </p>
                    {progress("lessons", l)}
                  </>
                ) : (
                  progress("resources", r)
                )}
                {record.seconds > 0 && (
                  <small>
                    {Math.floor(record.position)} / {Math.floor(record.seconds)}{" "}
                    seconds
                  </small>
                )}
                <label>
                  Manual progress (%)
                  <input
                    key={r.id + "-" + record.percent}
                    type="number"
                    min="0"
                    max="100"
                    disabled={!trackingAllowed}
                    defaultValue={record.percent || 0}
                    onBlur={(e) => {
                      if (
                        e.target.value &&
                        e.target.validity.valid &&
                        +e.target.value !== (record.percent || 0)
                      )
                        updateProgress({ percent: +e.target.value });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.target.blur();
                    }}
                  />
                </label>
              </div>
            )}
            <div className="row">
              {pos > 0 && (
                <a className="button" href={href("lessons", list[pos - 1].id)}>
                  <ArrowLeft />
                  Previous lesson
                </a>
              )}
              {trackingAllowed &&
                !(r ? meaningfulProgress(record) : l.started) && (
                  <button onClick={() => updateProgress({ started: true })}>
                    <PlayCircle />
                    Start learning
                  </button>
                )}
              <button
                className="primary"
                disabled={!trackingAllowed}
                onClick={() =>
                  updateProgress({
                    percent: (r ? record.percent === 100 : l.done) ? 0 : 100,
                  })
                }
              >
                <CircleCheck />
                {(r ? record.percent === 100 : l.done)
                  ? "Reopen"
                  : "Mark as completed"}
              </button>
              {pos >= 0 && pos < list.length - 1 && (
                <a className="button" href={href("lessons", list[pos + 1].id)}>
                  Next lesson
                  <ChevronRight />
                </a>
              )}
            </div>
            {course && (
              <div className="panel">
                {course.enrolled &&
                  (l.optional || pos === list.length - 1) &&
                  nextAction(d, course).item.id !== l.id && (
                    <a
                      href={nextAction(d, course).url}
                      className="button primary"
                    >
                      {nextAction(d, course).label} <ArrowRight />
                    </a>
                  )}
                {examLinks(courseTests(d, course))}
                <a
                  className="path-line"
                  href={href("courses", course.id, "objective")}
                >
                  Review objective <ChevronRight />
                </a>
              </div>
            )}
          </div>
        </div>
      </>
    );
  }
  function exam() {
    const a = target,
      attempts = d.attempts.filter((x) => x.assessment === id),
      last = attempts.at(-1),
      running = last?.status === "In progress";
    const qs = running
      ? last.snapshot
      : d.questions.filter((q) => q.assessment === id);
    const q = qs[question];
    const parent = path(d, "assessments", a).courses;
    const following = parent && nextAction(d, parent);
    const saveAnswer = (v) =>
      commit(
        (n) => (find(n, "attempts", last.id).answers[q?.id || "work"] = v),
      );
    function start() {
      index(0);
      commit((n) =>
        n.attempts.push({
          id: uid(),
          assessment: id,
          snapshot: qs,
          pass: a.pass,
          answers: {},
          date: new Date().toLocaleDateString(),
          status: "In progress",
        }),
      );
    }
    function submit() {
      if (!confirm("Submit this attempt for grading?")) return;
      commit((n) => {
        let x = find(n, "attempts", last.id);
        Object.assign(x, grade(x.snapshot, x.answers, x.pass));
      });
    }
    return (
      <>
        {crumbs(page, a)}
        {header(a.title, controls(page, a))}
        <div className="panel">
          {badge(page, a)}
          {a.duration && <p>{a.duration}</p>}
          <p>{a.instructions}</p>
          {!qs.length && !running && (
            <p>This assessment requires manual grading after submission.</p>
          )}
          {[...new Set([a.url, ...(a.sources || [])].filter(Boolean))].map(
            (u, i) => (
              <a
                className="button"
                href={u}
                key={u}
                target="_blank"
                rel="noreferrer"
              >
                {(u === a.url && a.sourceLabel) ||
                  (i === 0 ? "Open source" : "Source " + (i + 1))}
                <ExternalLink />
              </a>
            ),
          )}
          {last?.status === "Submitted" ? (
            <p>
              Awaiting manual grading. Review your work and save a score in the
              attempt history below.
            </p>
          ) : !running ? (
            <button className="primary" onClick={start}>
              {last?.status === "Failed"
                ? "Retry assessment"
                : last
                  ? "New attempt"
                  : "Start assessment"}
            </button>
          ) : (
            <>
              <div className="row">
                {qs.map((v, i) => (
                  <button
                    className={i === question ? "active" : ""}
                    key={v.id}
                    onClick={() => index(i)}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
              <h3>{q?.title || "Work and answers"}</h3>
              {q?.type === "Numeric answer" && (
                <p>Enter a number or fraction. Do not include units.</p>
              )}
              {!qs.length &&
                d.questions.some((item) => item.assessment === id) && (
                  <p>
                    This attempt predates the question set. To use the new
                    questions, submit this attempt, then select New attempt.
                  </p>
                )}
              {q?.options?.length ? (
                q.options.map((o) => (
                  <label key={o}>
                    <input
                      type="radio"
                      name="choice"
                      checked={last.answers[q.id] === o}
                      onChange={() => saveAnswer(o)}
                    />
                    {o}
                  </label>
                ))
              ) : (
                <textarea
                  aria-label="Response"
                  key={q?.id || last.id}
                  defaultValue={last.answers[q?.id || "work"]}
                  onChange={(e) => {
                    const input = e.currentTarget;
                    clearTimeout(input.autosave);
                    input.autosave = setTimeout(
                      () => saveAnswer(input.value),
                      600,
                    );
                  }}
                  onBlur={(e) => {
                    clearTimeout(e.target.autosave);
                    saveAnswer(e.target.value);
                  }}
                  rows={q?.type === "Numeric answer" ? 2 : 6}
                  placeholder={
                    q?.type === "Numeric answer"
                      ? "Number or fraction"
                      : "Enter your work. Leave the field to save."
                  }
                />
              )}
              <button className="primary" onClick={submit}>
                Submit attempt
              </button>
            </>
          )}
        </div>
        {parent && last && !running && (
          <div className="panel">
            {last.status === "Passed" && following.item.id !== a.id && (
              <a className="button primary" href={following.url}>
                {following.label} <ArrowRight />
              </a>
            )}
            <p>
              <a href={href("semesters", parent.semester)}>Back to semester</a>
            </p>
          </div>
        )}
        <h2>Attempt history</h2>
        {attempts
          .slice()
          .reverse()
          .map((x) => (
            <details key={x.id} open={x === last && !running}>
              <summary>
                {x.date} · {x.status} {x.score != null && x.score + "%"}
              </summary>
              {x.snapshot?.map((v) => {
                const result =
                  x.status === "In progress"
                    ? null
                    : answerResult(v, x.answers[v.id]);
                return (
                  <p key={v.id}>
                    {v.title} — {x.answers[v.id] || "No answer"}
                    {result !== null &&
                      (result ? " · Correct" : " · Incorrect")}
                    {x.status !== "In progress" &&
                      v.answer &&
                      " · Key: " + v.answer}
                  </p>
                );
              })}
              {x.status !== "In progress" &&
                [
                  ...new Set(
                    x.snapshot.flatMap((v) =>
                      v.solutionUrl ? [v.solutionUrl] : [],
                    ),
                  ),
                ].map((url, i) => (
                  <p key={url}>
                    <a href={url} target="_blank" rel="noreferrer">
                      Official solutions{i ? " " + (i + 1) : ""}{" "}
                      <ExternalLink />
                    </a>
                  </p>
                ))}
              <p>{x.answers.work}</p>
              {x.status === "Submitted" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const score = +e.target.score.value;
                    commit((n) =>
                      Object.assign(find(n, "attempts", x.id), {
                        score,
                        status: score >= x.pass ? "Passed" : "Failed",
                      }),
                    );
                  }}
                >
                  <label>
                    Final score including manually graded questions
                    <input
                      type="number"
                      min="0"
                      max="100"
                      required
                      name="score"
                    />
                  </label>
                  <button>Save grade</button>
                </form>
              )}
              <button
                onClick={() => {
                  if (confirm("Remove this attempt?"))
                    commit((n) => remove(n, "attempts", x.id));
                }}
              >
                Delete attempt
              </button>
            </details>
          ))}
      </>
    );
  }
  function catalog() {
    let all = [];
    for (const t of query ? Object.keys(fields) : [page])
      for (const x of d[t] || []) {
        if (!query && page === "courses" && !x.enrolled) continue;
        const p = path(d, t, x),
          v = t === "bookmarks" ? Object.values(p).at(-2) : x;
        const key = t === "bookmarks" ? Object.keys(p).at(-2) : t;
        if (!v) continue;
        const paths =
          key === "resources"
            ? d.links
                .filter((a) => a.resource === v.id)
                .map((a) => path(d, "lessons", find(d, "lessons", a.lesson)))
            : [];
        const contexts = paths.length ? paths : [p];
        if (
          ![
            v.title,
            v.institution,
            v.description,
            v.subject,
            v.instructor,
            v.url,
            x.folder,
            x.tags,
            ...Object.values(p).map((o) => o.title),
          ]
            .join(" ")
            .toLowerCase()
            .includes(query.trim().toLowerCase())
        )
          continue;
        if (
          !contexts.some((c) =>
            Object.entries(filters).every(
              ([k, val]) =>
                !val ||
                (k === "programs" || k === "semesters"
                  ? c[k]?.id
                  : k === "status"
                    ? status(d, key, v)
                    : k === "folder"
                      ? x.folder
                      : k === "tags"
                        ? x.tags?.includes(val)
                          ? val
                          : null
                        : v[k] || c.courses?.[k]) === val,
            ),
          )
        )
          continue;
        all.push({ t, x, v, key });
      }
    const values = (k) => [
      ...new Set(
        [...d.courses, ...d.resources, ...d.bookmarks]
          .flatMap((x) => x[k])
          .filter(Boolean),
      ),
    ];
    return (
      <>
        {header(
          query
            ? "Search results"
            : page === "courses"
              ? "Enrolled courses"
              : Object.keys(navigation)[pages.indexOf(page)],
          ["programs", "resources", "assessments"].includes(page) && btn(page),
        )}
        <div className="row">
          <button onClick={() => expand(!expanded)}>
            <Funnel />
            Filters
          </button>
          <Icon
            icon={Grid2X2}
            label="Grid view"
            onClick={() => display("grid")}
          />
          <Icon icon={List} label="List view" onClick={() => display("list")} />
          <span>{all.length} items</span>
        </div>
        {expanded && (
          <div className="filters">
            {Object.entries({
              institution: values("institution"),
              programs: d.programs,
              semesters: d.semesters,
              subject: values("subject"),
              type: [
                ...new Set([
                  ...kinds,
                  ...values("type"),
                  ...d.assessments.map((x) => x.type),
                ]),
              ],
              status: [
                "Not enrolled",
                "Not started",
                "In progress",
                "Completed",
                "Submitted",
                "Passed",
                "Failed",
              ],
              folder: values("folder"),
              tags: values("tags"),
            }).map(([k, options]) => (
              <select
                aria-label={k}
                key={k}
                value={filters[k] || ""}
                onChange={(e) => filter({ ...filters, [k]: e.target.value })}
              >
                <option value="">All {k}</option>
                {options.map((o) => (
                  <option key={o.id || o} value={o.id || o}>
                    {o.semester
                      ? o.title
                      : o.program
                        ? find(d, "programs", o.program).title + " / " + o.title
                        : o.title || o}
                  </option>
                ))}
              </select>
            ))}
            <button onClick={() => filter({})}>Clear filters</button>
          </div>
        )}
        {!all.length && (
          <p className="empty">
            Nothing here yet. Add an item or adjust your filters.
          </p>
        )}
        <div
          className={(view || prefs.view) === "list" ? "stack compact" : "grid"}
        >
          {all.map(({ t, x, v, key }) =>
            t === "bookmarks" ? (
              <article key={x.id} className="panel">
                <small>
                  {x.folder || "Unfiled"} · {x.tags?.join(", ")}
                </small>
                <h3>
                  <a href={href(key, v.id)}>{v.title}</a>
                </h3>
                {controls(t, x)}
              </article>
            ) : (
              card(t, x)
            ),
          )}
        </div>
      </>
    );
  }
  async function importFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = "";
    wait(true);
    try {
      const input = parseImport(file, await file.text());
      if (
        input.scope === "backup" &&
        !confirm(
          "Replace all records and PDFs with this backup and rotate extension key?",
        )
      )
        return;
      await commit((n) => merge(n, input));
      alert("Import complete");
    } catch (err) {
      warn(err);
    } finally {
      wait(false);
    }
  }
  function settings() {
    return (
      <>
        {header("Settings")}
        <div className="panel form">
          <h2>Appearance and learning</h2>
          {Object.entries({
            theme: ["light", "dark"],
            font: [14, 15, 16, 17, 18, 20, 22],
            view: ["grid", "list"],
          }).map(([k, opts]) => (
            <label key={k}>
              {
                {
                  font: "Font size",
                  theme: "Appearance",
                  view: "Library layout",
                }[k]
              }
              <select
                value={prefs[k] || (k === "font" ? 18 : opts[0])}
                onChange={(e) => {
                  setPref({
                    [k]: k === "font" ? +e.target.value : e.target.value,
                  });
                  display("");
                }}
              >
                {opts.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          ))}
          <label>
            Video completion threshold (%)
            <input
              type="number"
              min="1"
              max="100"
              defaultValue={prefs.threshold || 95}
              onBlur={(e) =>
                e.target.value &&
                e.target.validity.valid &&
                setPref({ threshold: +e.target.value })
              }
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={prefs.metadata !== false}
              onChange={(e) => setPref({ metadata: e.target.checked })}
            />
            Fetch metadata when adding a URL
          </label>
          <h2>
            <Puzzle /> Browser extension
          </h2>
          <ol className="setup-steps">
            <li>
              Open chrome://extensions or edge://extensions in your browser,
              enable Developer mode, and load the <code>extension/</code> folder
              from the Learning Hub project.
            </li>
            <li>
              Enable pairing below and copy the pairing key. Open the extension
              popup on a learning page and choose Pair.
            </li>
            <li>
              Open a registered resource. For automatic video resume, choose
              Enable auto-resume on this site in the popup. Allow the website
              permission.
            </li>
            <li>
              Play a compatible video, or use Start learning / Mark as completed
              for reading. Progress is synced to this app. Keep the local server
              running.
            </li>
          </ol>
          <p className="tracking-note">
            Register individual video or lesson URLs. A course homepage does not
            track every child page or an embedded cross-origin video. Use manual
            progress for articles and unsupported players.
          </p>
          <label>
            <input
              type="checkbox"
              checked={!!prefs.extension}
              onChange={(e) => setPref({ extension: e.target.checked })}
            />
            Enable local pairing
          </label>
          {prefs.extension && (
            <>
              <button
                onClick={() =>
                  navigator.clipboard
                    .writeText(d.token)
                    .then(() => alert("Pairing key copied"))
                    .catch(warn)
                }
              >
                Copy pairing key
              </button>
              <button onClick={() => commit((n) => (n.rotate = true))}>
                Rotate key
              </button>
            </>
          )}
          <h2>Data and backups</h2>
          <p>Storage · {d.location}</p>
          <small>
            Set HUB_DATA before startup to choose another folder. Export a
            backup first.
          </small>
          <div className="row">
            {[
              "backup",
              "programs",
              "courses",
              "resources",
              "assessments",
              "bookmarks",
              "progress",
            ].map((t) => (
              <button key={t} onClick={() => download(d, t).catch(warn)}>
                <Download />
                {t}
              </button>
            ))}
          </div>
          <label>
            <Upload /> Import JSON or resource CSV
            <input
              type="file"
              accept=".json,.csv"
              disabled={loading}
              onChange={importFile}
            />
          </label>
          <button
            className="danger"
            onClick={() => {
              if (
                confirm(
                  "Permanently delete all records, local PDFs and settings?",
                )
              )
                commit((n) => {
                  for (const k of tables) n[k] = [];
                  n.prefs = {};
                  n.rotate = true;
                });
            }}
          >
            Reset all data
          </button>
        </div>
      </>
    );
  }
  const render = () => {
    if (query) return catalog();
    if (id && !target)
      return (
        <p>
          Item unavailable. <a href="#home">Dashboard</a>
        </p>
      );
    if (target)
      return resource || lesson
        ? workspace()
        : page === "assessments"
          ? exam()
          : detail();
    if (page === "home" || !page) return dashboard();
    return page === "settings"
      ? settings()
      : [
            "resources",
            "courses",
            "assessments",
            "programs",
            "bookmarks",
          ].includes(page)
        ? catalog()
        : dashboard();
  };
  return (
    <div
      className={
        "app " + (collapsed ? "closed " : "") + (drawer ? "shown" : "")
      }
    >
      {drawer && (
        <button
          className="shade"
          aria-label="Close menu"
          onClick={() => open(false)}
        />
      )}
      <aside>
        <div className="brand">
          <GraduationCap size={29} />
          Learning Hub
        </div>
        {Object.entries(navigation).map(([name, I], i) => (
          <a
            key={name}
            href={href(pages[i])}
            onClick={() => {
              search("");
              open(false);
              filter({});
            }}
            className={(page || "home") === pages[i] ? "active" : ""}
          >
            <I />
            {name}
          </a>
        ))}
      </aside>
      <main>
        <header>
          <Icon
            icon={collapsed ? PanelLeftOpen : PanelLeftClose}
            label="Toggle navigation"
            onClick={() => {
              if (matchMedia("(max-width: 820px)").matches) open(!drawer);
              else {
                localStorage.nav = !collapsed;
                collapse(!collapsed);
              }
            }}
          />
          <div className="search">
            <Search />
            <input
              aria-label="Global search"
              placeholder="Search courses, lessons, resources…"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {query && (
              <Icon label="Clear search" icon={X} onClick={() => search("")} />
            )}
          </div>
          <Icon
            icon={Upload}
            label="Import JSON or CSV"
            onClick={() => document.getElementById("import").click()}
          />
          <input
            hidden
            id="import"
            type="file"
            accept=".csv,.json"
            onChange={importFile}
          />
        </header>
        <section className="body">
          {error && (
            <div role="alert">
              {error}
              <button onClick={() => location.reload()}>Reload</button>
              <button onClick={() => report("")}>Dismiss</button>
            </div>
          )}
          {loading ? "Importing…" : render()}
        </section>
      </main>
      {modal && (
        <div className="overlay">
          <Editor {...modal} d={d} close={() => edit(null)} commit={commit} />
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Hub />);
