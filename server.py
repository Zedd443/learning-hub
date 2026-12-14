import os, json, sqlite3, secrets, time, uuid, base64, hashlib
from pathlib import Path
from contextlib import contextmanager
from urllib.parse import urlsplit
from fastapi import FastAPI, Request, HTTPException, Response
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse
from metadata import metadata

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
                "BEGIN IMMEDIATE;" + (ROOT / "migrations/001.sql").read_text()
            )
            conn.execute(
                "INSERT INTO settings VALUES(1,0,?,?)",
                ("{}", secrets.token_urlsafe(32)),
            )
            replace(conn, json.loads((ROOT / "templates/demo.json").read_text()))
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
    for key in ["thumbnail", "url"]:
        if r.get(key) and not (
            key == "url" and table == "resources" and r[key].startswith("pdf:")
        ):
            check(web(r[key]), "Use an HTTP or HTTPS URL")
    if table == "resources":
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
    fields = schema[table]
    extra = {k: v for k, v in r.items() if k not in ["id", "requires", "tags", *fields]}
    values = [r["id"], *[r.get(k) or None for k in fields], json.dumps(extra)]
    conn.execute(f"INSERT INTO {table} VALUES({','.join('?' for _ in values)})", values)


def replace(conn, state):
    check(all(isinstance(state.get(t), list) for t in schema), "Incomplete backup")
    prefs = state.get("prefs", {})
    check(isinstance(prefs, dict), "Invalid settings")
    check(
        prefs.get("theme", "light") in ["light", "dark"]
        and prefs.get("view", "grid") in ["grid", "list"],
        "Invalid appearance",
    )
    number(prefs.get("threshold", 95), 1, 100)
    number(prefs.get("font", 16), 14, 22)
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


@app.post("/api/extension")
def extension(req: Request, payload: dict):
    with db(True) as conn:
        version, prefs, token = conn.execute(
            "SELECT version,prefs,token FROM settings"
        ).fetchone()
        prefs = json.loads(prefs)
        if not prefs.get("extension") or not secrets.compare_digest(
            req.headers.get("authorization", ""), "Bearer " + token
        ):
            raise HTTPException(403, "Enable extension and check pairing key")
        url = payload["url"]
        check(web(url), "Invalid page")
        row = conn.execute(
            "SELECT id,data FROM resources WHERE url=?", (url,)
        ).fetchone()
        action = payload.get("action")
        changed = False
        if not row and action == "add":
            rid = str(uuid.uuid4())
            item = dict(
                id=rid,
                title=payload.get("title") or url,
                institution=urlsplit(url).hostname,
                url=url,
                type="Video lecture" if payload.get("seconds") else "Article",
            )
            insert(conn, "resources", item)
            row = (rid, json.dumps(item))
            changed = True
        if not row:
            return {}
        rid, data = row
        saved = conn.execute("SELECT data FROM progress WHERE id=?", (rid,)).fetchone()
        p = json.loads(saved[0]) if saved else {"percent": 0}
        if action in ("save", "complete"):
            seconds = payload.get("seconds", 0)
            position = payload.get("position", 0)
            number(seconds)
            number(position)
            if seconds:
                p.update(seconds=seconds, position=min(position, seconds))
                p["percent"] = max(p["percent"], int(100 * p["position"] / seconds))
            if action == "complete" or p["percent"] >= prefs.get("threshold", 95):
                p["percent"] = 100
            p["last"] = int(time.time() * 1000)
            conn.execute(
                "INSERT OR REPLACE INTO progress VALUES(?,?)", (rid, json.dumps(p))
            )
            changed = True
        if changed:
            conn.execute("UPDATE settings SET version=version+1")
        names = conn.execute(
            "SELECT DISTINCT json_extract(c.data,'$.title') FROM links x JOIN lessons l ON l.id=x.lesson JOIN modules m ON l.module=m.id JOIN courses c ON m.course=c.id WHERE x.resource=?",
            (rid,),
        )
        return dict(title=json.loads(data)["title"], courses=[r[0] for r in names], **p)


app.mount("/", StaticFiles(directory=ROOT / "dist", html=True, check_dir=False))
if __name__ == "__main__":
    import uvicorn

    with db():
        pass
    uvicorn.run(app, host="127.0.0.1", port=8765)
