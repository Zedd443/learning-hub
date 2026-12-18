import os, json, sqlite3, secrets, time, uuid, base64, hashlib
from pathlib import Path
from contextlib import contextmanager
from urllib.parse import urlsplit
import re
import math
from fastapi import FastAPI, Request, HTTPException, Response
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse
from metadata import metadata
from external_routes import identity as url_identity, resolve

from migrations.curriculum import expand
from migrations.endpoints import upgrade_endpoints
from migrations.upgrade import upgrade_records, upgrade_enrollments, upgrade_assessments, upgrade_focus, meaningful

ROOT = Path(__file__).parent.resolve()
HOME = Path(os.getenv("HUB_DATA", ROOT / "data")).resolve()
ORIGIN = "http://127.0.0.1:8765"
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
schema = dict(
    programs=[],
    semesters=["program"],
    courses=["semester"],
    modules=["course"],
    lessons=["module"],
    resources=["url"],
    links=["lesson", "resource"],
    progress=[],
    assessments=["course", "module", "semester"],
    questions=["assessment"],
    attempts=["assessment"],
    bookmarks=["course", "lesson", "assessment", "resource"],
)
types = [
    "Video lecture",
    "Article",
    "Textbook",
    "Lecture notes",
    "PDF",
    "Interactive exercise",
    "Problem set",
    "Examination",
    "External course",
]


def check(cond, msg):
    if not cond:
        raise HTTPException(422, msg)


@contextmanager
def db(write=False):
    HOME.mkdir(exist_ok=True, parents=True)
    conn = sqlite3.connect(HOME / "hub.sqlite", timeout=15)
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        if not conn.execute("PRAGMA user_version").fetchone()[0]:
            conn.executescript(
                "BEGIN IMMEDIATE;" + (ROOT / "migrations/001.sql").read_text(encoding="utf-8")
            )
            conn.execute(
                "INSERT INTO settings VALUES(1,0,?,?)",
                ("{}", secrets.token_urlsafe(32)),
            )
            replace(conn, json.loads((ROOT / "templates/demo.json").read_text(encoding="utf-8")))
            conn.commit()
        if conn.execute("PRAGMA user_version").fetchone()[0] < 2:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("PRAGMA user_version").fetchone()[0] < 2:
                saved = read(conn)
                upgrade_records(saved)
                upgrade_enrollments(saved, force=True)
                saved["prefs"]["font"] = 18
                replace(conn, saved)
                conn.execute("PRAGMA user_version=2")
            conn.commit()
        if conn.execute("PRAGMA user_version").fetchone()[0] < 3:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("PRAGMA user_version").fetchone()[0] < 3:
                saved = read(conn)
                upgrade_assessments(saved)
                replace(conn, saved)
                conn.execute("PRAGMA user_version=3")
            conn.commit()
        if conn.execute("PRAGMA user_version").fetchone()[0] < 4:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("PRAGMA user_version").fetchone()[0] < 4:
                saved = read(conn)
                upgrade_focus(saved)
                replace(conn, saved)
                conn.execute("PRAGMA user_version=4")
            conn.commit()
        if conn.execute("PRAGMA user_version").fetchone()[0] < 5:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("PRAGMA user_version").fetchone()[0] < 5:
                saved = read(conn)
                expand(saved)
                replace(conn, saved)
                conn.execute("PRAGMA user_version=5")
            conn.commit()
        if conn.execute("PRAGMA user_version").fetchone()[0] < 6:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("PRAGMA user_version").fetchone()[0] < 6:
                saved = read(conn)
                upgrade_endpoints(saved)
                replace(conn, saved)
                conn.execute("PRAGMA user_version=6")
            conn.commit()
        conn.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield conn
        conn.commit()
    finally:
        conn.close()


def web(url):
    p = urlsplit(url)
    return (
        p.scheme in ("http", "https")
        and p.hostname
        and not p.username
        and not any(c in url for c in "\r\n\\")
    )


def number(x, low=0, high=1e15):
    check(type(x) in (int, float) and low <= x <= high, "Invalid numeric value")


def validate(table, r, conn):
    check(
        isinstance(r, dict) and isinstance(r.get("id"), str) and 0 < len(r["id"]) < 160,
        "Missing ID in " + table,
    )
    allowed = {
        "attempts": {"answers", "snapshot"},
        "bookmarks": {"tags"},
        "questions": {"options"},
        "resources": {"pageAliases"},
        "courses": {"requires"},
        "assessments": {"sources"},
    }
    for k, v in r.items():
        if k not in allowed.get(table, set()):
            check(
                isinstance(v, (str, int, float, bool, type(None))),
                f"Invalid {table}.{k}",
            )
    for k in [
        "requirements",
        "date",
        "title",
        "description",
        "institution",
        "subject",
        "type",
        "thumbnail",
        "instructor",
        "folder",
        "objectives",
        "instructions",
        "answer",
        "url",
        "due",
        "duration",
        "status",
    ]:
        if k in r:
            check(isinstance(r[k], str), "Expected text for " + k)
    if table not in ["links", "progress", "attempts", "bookmarks"]:
        check(r.get("title", "").strip(), "Missing title in " + table)
    for key in ["thumbnail", "url", "solutionUrl"]:
        if r.get(key) and not (
            key == "url" and table == "resources" and r[key].startswith("pdf:")
        ):
            check(web(r[key]), "Use an HTTP or HTTPS URL")
    if table == "resources":
        aliases = r.get("pageAliases", [])
        check(isinstance(aliases, list) and len(aliases) <= 200
              and all(isinstance(a, str) and len(a) <= 5000 and web(a) for a in aliases),
              "Invalid resource page links")
        check(
            r.get("type") in types and r.get("url"),
            "Invalid resource type or missing URL",
        )
        if r["url"].startswith("pdf:"):
            check(
                conn.execute(
                    "SELECT 1 FROM documents WHERE hash=?", (r["url"][4:],)
                ).fetchone(),
                "Local PDF missing. Import a full backup.",
            )
    if table == "links" and "endpoint" in r:
        check(isinstance(r["endpoint"], str) and web(r["endpoint"]), "Invalid lesson endpoint")
    if table == "lessons":
        if "sectionPercent" in r:
            number(r["sectionPercent"], 0, 100)
        if "focus" in r:
            check(isinstance(r["focus"], str), "Invalid study focus")
    if table == "progress":
        number(r.get("percent"), 0, 100)
        for k in ["position", "seconds", "page", "pages", "last"]:
            if k in r:
                number(r[k])
    if table == "assessments":
        number(r.get("pass"), 0, 100)
        check(
            isinstance(r.get("sources", []), list)
            and all(web(s) for s in r.get("sources", [])),
            "Invalid exam sources",
        )
    if table == "courses":
        check(isinstance(r.get("requires", []), list), "Invalid prerequisites")
        check(isinstance(r.get("enrolled", False), bool), "Invalid enrollment")
    if table == "bookmarks":
        check(
            isinstance(r.get("tags", []), list)
            and all(isinstance(s, str) for s in r.get("tags", [])),
            "Invalid tags",
        )
    if table == "questions":
        check(
            r.get("type")
            in [
                "Multiple choice",
                "True / false",
                "Short answer",
                "Numeric answer",
                "Essay",
                "Problem set",
                "Practical assignment",
                "External examination",
            ],
            "Invalid question type",
        )
        options = r.get("options", [])
        check(
            isinstance(options, list) and all(isinstance(o, str) for o in options),
            "Invalid answer options",
        )
        if r["type"] == "Numeric answer":
            parts = re.split(r"\s*/\s*", r.get("answer", "").strip())
            numeric = r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?"
            check(len(parts) <= 2 and all(re.fullmatch(numeric, p) for p in parts),
                  "Use a number or fraction as the answer")
            for part in parts:
                check(math.isfinite(float(part)), "Use a finite number")
            check(len(parts) != 2 or float(parts[1]) != 0, "Zero denominator")
            check(len(parts) == 1 or math.isfinite(float(parts[0]) / float(parts[1])), "Use a finite fraction")
            number(r.get("tolerance", 0), 0, 1e12)
        if r["type"] in ("Multiple choice", "True / false"):
            check(
                len(set(options)) >= 2 and r.get("answer") in options,
                "Answer must match an option",
            )
    if table == "attempts":
        check(
            isinstance(r.get("answers"), dict)
            and all(isinstance(v, str) for v in r["answers"].values()),
            "Invalid answers",
        )
        check(
            r.get("status") in ("In progress", "Submitted", "Passed", "Failed"),
            "Invalid status",
        )
        check(isinstance(r.get("snapshot"), list), "Missing question snapshot")
        for q in r["snapshot"]:
            validate("questions", q, conn)
        if r.get("score") is not None:
            number(r["score"], 0, 100)


def insert(conn, table, r):
    validate(table, r, conn)
    if table == "courses":
        r.setdefault("enrolled", False)
    fields = schema[table]
    extra = {k: v for k, v in r.items() if k not in ["id", "requires", "tags", *fields]}
    values = [r["id"], *[r.get(k) or None for k in fields], json.dumps(extra)]
    conn.execute(f"INSERT INTO {table} VALUES({','.join('?' for _ in values)})", values)


def replace(conn, state):
    check(all(isinstance(state.get(t), list) for t in schema), "Incomplete backup")
    if any(isinstance(c, dict) and "enrolled" not in c for c in state["courses"]):
        upgrade_records(state)
        upgrade_enrollments(state)
    prefs = state.get("prefs", {})
    check(isinstance(prefs, dict), "Invalid settings")
    check(
        prefs.get("theme", "light") in ["light", "dark"]
        and prefs.get("view", "grid") in ["grid", "list"],
        "Invalid appearance",
    )
    number(prefs.get("threshold", 95), 1, 100)
    number(prefs.get("font", 18), 14, 22)
    for table in ["tags", "prerequisites", *reversed(schema)]:
        conn.execute("DELETE FROM " + table)
    for table in schema:
        for r in state[table]:
            insert(conn, table, r)
    graph = {r["id"]: r.get("requires", []) for r in state["courses"]}
    done = set()

    def visit(node, path):
        check(node not in path, "Circular course prerequisites")
        if node in done:
            return
        for dep in graph[node]:
            conn.execute("INSERT INTO prerequisites VALUES(?,?)", (node, dep))
            visit(dep, path | {node})
        done.add(node)

    for node in graph:
        visit(node, set())
    for r in state["bookmarks"]:
        for tag in r.get("tags", []):
            conn.execute("INSERT INTO tags VALUES(?,?)", (r["id"], tag))
    conn.execute(
        "DELETE FROM documents WHERE 'pdf:'||hash NOT IN (SELECT url FROM resources)"
    )
    conn.execute("UPDATE settings SET version=version+1,prefs=?", (json.dumps(prefs),))


def read(conn):
    result = {}
    for table, keys in schema.items():
        result[table] = [
            dict(
                json.loads(row[-1]),
                id=row[0],
                **{k: v for k, v in zip(keys, row[1:]) if v},
            )
            for row in conn.execute("SELECT * FROM " + table + " ORDER BY rowid")
        ]
    for table, relation, key in [
        ("courses", "prerequisites", "requires"),
        ("bookmarks", "tags", "tags"),
    ]:
        lookup = {r["id"]: r for r in result[table]}
        for parent, val in conn.execute("SELECT * FROM " + relation):
            lookup[parent].setdefault(key, []).append(val)
    version, prefs, token = conn.execute(
        "SELECT version,prefs,token FROM settings"
    ).fetchone()
    return dict(
        result,
        version=version,
        prefs=json.loads(prefs),
        location=str(HOME),
        token=token,
    )


@app.middleware("http")
async def protect(req: Request, call_next):
    origin = req.headers.get("origin", "")
    if (
        req.headers.get("host") != "127.0.0.1:8765"
        or (
            origin
            and origin != ORIGIN
            and not (
                req.url.path == "/api/extension"
                and origin.startswith("chrome-extension://")
            )
        )
        or (req.method != "GET" and req.headers.get("x-hub") != "1")
    ):
        return JSONResponse({"detail": "Use " + ORIGIN}, 403)
    try:
        res = await call_next(req)
    except (
        sqlite3.Error,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        RecursionError,
    ) as e:
        return JSONResponse({"detail": "Invalid data: " + str(e)}, 422)
    if res.headers.get("content-type") == "application/json":
        res.headers["Content-Type"] = "application/json; charset=utf-8"
    res.headers["X-Frame-Options"] = "DENY"
    res.headers["Cache-Control"] = "no-store"
    return res


@app.get("/api/state")
def state():
    with db() as conn:
        return read(conn)


@app.put("/api/state")
def save(payload: dict):
    with db(True) as conn:
        if (
            payload.get("version")
            != conn.execute("SELECT version FROM settings").fetchone()[0]
        ):
            raise HTTPException(
                409, "Data changed in another tab or extension. Reload before retrying."
            )
        for key, encoded in payload.get("documents", {}).items():
            body = base64.b64decode(encoded, validate=True)
            check(
                body.startswith(b"%PDF-") and hashlib.sha256(body).hexdigest() == key,
                "Invalid PDF",
            )
            conn.execute("INSERT OR IGNORE INTO documents VALUES(?,?)", (key, body))
        if payload.get("rotate") or not conn.execute("SELECT 1 FROM courses LIMIT 1").fetchone():
            if payload.get("lessons") and not any(l.get("focus") for l in payload["lessons"]):
                upgrade_focus(payload)
            expand(payload)
            upgrade_endpoints(payload)
        replace(conn, payload)
        if payload.get("rotate"):
            conn.execute("UPDATE settings SET token=?", (secrets.token_urlsafe(32),))
        return read(conn)


@app.get("/api/pdf/{key}")
def pdf(key: str):
    with db() as conn:
        row = conn.execute("SELECT body FROM documents WHERE hash=?", (key,)).fetchone()
        if not row:
            raise HTTPException(404, "Missing PDF")
        return Response(row[0], media_type="application/pdf")


@app.post("/api/metadata")
def lookup(payload: dict):
    try:
        return metadata(payload["url"])
    except Exception:
        raise HTTPException(422, "Metadata unavailable. Enter details manually.")


def resource_courses(conn, rid):
    return [
        {"id": course_id, "title": title, "enrolled": bool(enrolled)}
        for course_id, title, enrolled in conn.execute(
            """SELECT DISTINCT c.id, json_extract(c.data,'$.title'),
                         json_extract(c.data,'$.enrolled')
               FROM links x JOIN lessons l ON l.id=x.lesson
               JOIN modules m ON m.id=l.module JOIN courses c ON m.course=c.id
               WHERE x.resource=?""", (rid,)
        )
    ]


def get_progress(conn, rid):
    saved = conn.execute("SELECT data FROM progress WHERE id=?", (rid,)).fetchone()
    return json.loads(saved[0]) if saved else {"percent": 0}


def save_progress(conn, rid, changes, threshold):
    """Apply a real learning action without touching unrelated state."""
    check(isinstance(changes, dict) and changes and set(changes) <= {
        "position", "seconds", "page", "pages", "percent", "started"
    }, "Invalid progress update")
    p = get_progress(conn, rid)
    for key, value in changes.items():
        if key == "started":
            check(isinstance(value, bool), "Invalid start action")
        elif key == "percent":
            number(value, 0, 100)
        else:
            number(value)
    if "seconds" in changes:
        check("position" in changes and changes["seconds"] > 0, "Invalid playback")
        changes = {**changes, "position": min(changes["position"], changes["seconds"])}
        reached = max(p["percent"], int(100 * changes["position"] / changes["seconds"]))
        changes["percent"] = 100 if reached >= threshold else reached
    if "page" in changes:
        check("pages" in changes and 1 <= changes["page"] <= changes["pages"], "Invalid PDF page")
    p.update(changes)
    if meaningful(p):
        p["started"] = True
    elif not meaningful(changes):
        return p, False
    p["last"] = int(time.time() * 1000)
    conn.execute("INSERT OR REPLACE INTO progress VALUES(?,?)", (rid, json.dumps(p)))
    return p, True


@app.post("/api/progress")
def update_progress(payload: dict):
    with db(True) as conn:
        rid, lesson_id = payload.get("resource"), payload.get("lesson")
        changes = payload["changes"]
        settings = json.loads(conn.execute("SELECT prefs FROM settings").fetchone()[0])
        lesson = None
        if lesson_id:
            row = conn.execute(
                """SELECT l.data, json_extract(c.data,'$.enrolled')
                   FROM lessons l JOIN modules m ON m.id=l.module
                   JOIN courses c ON c.id=m.course WHERE l.id=?""", (lesson_id,)
            ).fetchone()
            check(row is not None, "Lesson missing")
            check(row[1], "Enroll in this course to save progress")
            lesson = json.loads(row[0])
            if rid:
                check(conn.execute("SELECT 1 FROM links WHERE resource=? AND lesson=?", (rid, lesson_id)).fetchone(), "Resource is not linked to this lesson")
        changed = False
        if rid:
            check(conn.execute("SELECT 1 FROM resources WHERE id=?", (rid,)).fetchone(), "Resource missing")
            courses = resource_courses(conn, rid)
            check(not courses or any(c["enrolled"] for c in courses), "Enroll in an associated course first")
            if lesson and lesson.get("scopedResource") == rid and set(changes) == {"percent"}:
                number(changes["percent"], 0, 100)
                changed = changes["percent"] != lesson.get("sectionPercent", 0)
            else:
                p, changed = save_progress(conn, rid, changes, settings.get("threshold", 95))
        else:
            check(lesson is not None, "Missing resource or lesson")
            check(not conn.execute("SELECT 1 FROM links WHERE lesson=?", (lesson_id,)).fetchone(), "Select a resource")
            check(changes.get("started") is True or changes.get("percent") in (0, 100), "Invalid lesson progress")
            lesson["started"] = True
            if "percent" in changes:
                lesson["done"] = changes["percent"] == 100
            changed = True
        if lesson_id and changed:
            lesson["started"] = True
            if rid and lesson.get("scopedResource") == rid and "percent" in changes:
                lesson["sectionPercent"] = changes["percent"]
            settings["lastLesson"] = lesson_id
            conn.execute("UPDATE lessons SET data=? WHERE id=?", (json.dumps(lesson), lesson_id))
            conn.execute("UPDATE settings SET prefs=? WHERE id=1", (json.dumps(settings),))
        if changed:
            conn.execute("UPDATE settings SET version=version+1")
        return read(conn)


def update_aliases(conn, row):
    data = {k: v for k, v in row.items() if k not in ("id", "url")}
    conn.execute("UPDATE resources SET data=? WHERE id=?", (json.dumps(data), row["id"]))


@app.post("/api/extension")
def extension(req: Request, payload: dict):
    action = payload.get("action")
    with db(action not in ("lookup", "find")) as conn:
        _, prefs, token = conn.execute(
            "SELECT version,prefs,token FROM settings"
        ).fetchone()
        prefs = json.loads(prefs)
        if not prefs.get("extension") or not secrets.compare_digest(
            req.headers.get("authorization", ""), "Bearer " + token
        ):
            raise HTTPException(403, "Enable extension and check pairing key")
        url = payload["url"]
        check(web(url), "Invalid page")
        check(action in ("lookup", "add", "save", "complete", "start", "manual", "find", "link", "unlink"),
              "Invalid extension action")
        records = [
            dict(json.loads(data), id=rid, url=original)
            for rid, original, data in conn.execute("SELECT id,url,data FROM resources WHERE url NOT LIKE 'pdf:%'")
        ]
        if action == "find":
            return {"resources": [
                {"id": r["id"], "title": r["title"], "host": urlsplit(r["url"]).hostname}
                for r in records
            ]}
        owner_url = payload.get("ownerUrl")
        if not isinstance(owner_url, str) or len(owner_url) > 2048 or not web(owner_url):
            owner_url = None
        section_links = [(rid, json.loads(data).get("endpoint"))
                         for rid, data in conn.execute("SELECT resource,data FROM links")]
        row, match = resolve(url, records, owner_url, section_links)
        changed = False
        if action == "link":
            check(match in ("unmatched", "section"), "This page already has a saved link")
            target = next((r for r in records if r["id"] == payload.get("resource")), None)
            check(target is not None, "Saved resource not found")
            target.setdefault("pageAliases", []).append(url)
            validate("resources", target, conn)
            update_aliases(conn, target)
            row, match, changed = target, "linked", True
        elif action == "unlink":
            check(match == "linked", "Only links you added can be removed here")
            row["pageAliases"] = [a for a in row["pageAliases"] if url_identity(a) != url_identity(url)]
            update_aliases(conn, row)
            conn.execute("UPDATE settings SET version=version+1")
            row, match = resolve(url, records, owner_url, section_links)
        elif not row and action == "add":
            check(match != "ambiguous", "Several resources match. Open the exact saved link.")
            rid = str(uuid.uuid4())
            identity = url_identity(url)
            row = dict(
                id=rid,
                title=payload.get("title") or url,
                institution=urlsplit(url).hostname,
                url="https://www.youtube.com/watch?v=" + identity[1] if identity[0] == "youtube" else url,
                type="Video lecture" if identity[0] == "youtube" or payload.get("seconds") else "Article",
            )
            insert(conn, "resources", row)
            match, changed = "exact", True
        if not row:
            return {"ambiguous": True} if match == "ambiguous" else {}
        rid = row["id"]
        inherited = match in ("section", "linked")
        video_tracking = not inherited and url_identity(row["url"])[0] not in (
            "brown-topic", "youtube-list", "youtube-channel"
        )
        courses = resource_courses(conn, rid)
        allowed = not courses or any(c["enrolled"] for c in courses)
        p = get_progress(conn, rid)
        if action in ("save", "complete", "start", "manual"):
            check(allowed, "Enroll in an associated course in Learning Hub first")
            changes = {}
            if action == "save":
                check(video_tracking, "Use manual progress for a collection or linked subpage")
                check(payload.get("seconds", 0) > 0, "No accessible video. Use Start learning or Mark as completed.")
                changes = dict(position=payload.get("position", 0), seconds=payload["seconds"])
            elif action == "start":
                changes = {"started": True}
            elif action == "complete":
                changes = {"percent": 100}
            elif action == "manual":
                changes = {"percent": payload["percent"]}
            p, changed = save_progress(conn, rid, changes, prefs.get("threshold", 95))
        if changed:
            conn.execute("UPDATE settings SET version=version+1")
        return dict(id=rid, title=row["title"], courses=[c["title"] for c in courses],
                    tracking_allowed=allowed, video_tracking=video_tracking, inherited=inherited, linked=match == "linked", **p)


app.mount("/", StaticFiles(directory=ROOT / "dist", html=True, check_dir=False))
if __name__ == "__main__":
    import uvicorn

    with db():
        pass
    uvicorn.run(app, host="127.0.0.1", port=8765)
