"""Upgrade old saved curricula without replacing IDs or user-edited fields."""
import json
from pathlib import Path

TRANSLATIONS = json.loads(
    Path(__file__).with_name("002_demo_translation.json").read_text(encoding="utf-8")
)

def repair_text(value):
    # Old Windows installations decoded UTF-8 with the system code page.
    if isinstance(value, str) and any(mark in value for mark in ("Â", "Ã", "â€", "â„", "â†", "â‰", "âˆ")):
        for encoding in ("cp1252", "latin1"):
            try:
                return value.encode(encoding).decode("utf-8")
            except UnicodeError:
                pass
    return value

def meaningful(progress):
    return bool(progress and (
        progress.get("started") or progress.get("percent", 0) > 0
        or progress.get("position", 0) > 0 or progress.get("page", 0) > 1
    ))

def upgrade_records(state):
    for table, mapping in TRANSLATIONS.items():
        for row in state[table]:
            if not isinstance(row, dict):
                continue
            for key in ("title", "description", "subject", "objectives", "instructions", "institution", "duration", "instructor"):
                if key in row:
                    row[key] = repair_text(row[key])
            for field, (before, after) in mapping.get(row.get("id"), {}).items():
                if row.get(field) == before:
                    row[field] = after

def upgrade_enrollments(state, force=False):
    # Existing records had no enrollment flag. Infer enrollment only from
    # genuine work in that specific course, never a visit or shared URL alone.
    if not force and not any("enrolled" not in c for c in state["courses"]):
        return
    progress = {p["id"]: p for p in state["progress"] if meaningful(p)}
    state["progress"] = list(progress.values())
    state["prefs"] = state.get("prefs", {})
    modules = {m["id"]: m["course"] for m in state["modules"]}
    assessments = {a["id"]: a for a in state["assessments"]}
    started_courses = set()
    for lesson in state["lessons"]:
        links = [link for link in state["links"] if link["lesson"] == lesson["id"]]
        worked = any(link["resource"] in progress for link in links)
        if lesson.get("started") and (worked or (not links and lesson.get("done"))):
            started_courses.add(modules.get(lesson["module"]))
        elif lesson.get("started") and not worked and not lesson.get("done"):
            lesson.pop("started", None)
    for attempt in state["attempts"]:
        assessment = assessments.get(attempt["assessment"], {})
        if assessment.get("course"):
            started_courses.add(assessment["course"])
        elif assessment.get("module"):
            started_courses.add(modules.get(assessment["module"]))
    for course in state["courses"]:
        course.setdefault("enrolled", course["id"] in started_courses)
    if state["prefs"].get("lastLesson") and not any(
        l["id"] == state["prefs"]["lastLesson"] and l.get("started") for l in state["lessons"]
    ):
        state["prefs"].pop("lastLesson", None)


ASSESSMENT_PACKS = json.loads(
    Path(__file__).with_name("003_assessment_packs.json").read_text(encoding="utf-8")
)


def upgrade_assessments(state):
    """Install vetted packs only where the original source is still in use."""
    occupied = {q.get("assessment") for q in state["questions"]}
    for assessment in state["assessments"]:
        pack = ASSESSMENT_PACKS.get(assessment.get("id"))
        if not assessment.get("demo") or not pack or assessment["id"] in occupied:
            continue
        fields = pack["fields"]
        if any(assessment.get(k) != before for k, (before, _) in fields.items()):
            continue
        for k, (_, after) in fields.items():
            assessment[k] = after
        state["questions"].extend(pack["questions"])


def upgrade_focus(state):
    """Keep original links and IDs, but distinguish core work from optional review."""
    guide = Path(__file__).with_name("004_focus.txt").read_text(encoding="utf-8")
    seed = json.loads((Path(__file__).parents[1] / "templates/demo.json").read_text(encoding="utf-8"))
    originals = {l["id"]: l for l in seed["lessons"]}
    courses = {c["id"] for c in state["courses"] if c.get("demo")}
    lessons = {l["id"]: l for l in state["lessons"]}
    links = {(l["lesson"], l["resource"]) for l in state["links"]}
    for line in guide.splitlines():
        course, *steps = line.split("|")
        if course not in courses:
            continue
        for i, focus in enumerate(steps):
            key = f"{course}m{i}"
            row, original = lessons.get(key), originals.get(key)
            if not row or not original or not all(row.get(k) == original.get(k) for k in ("module","title","description")):
                continue
            if not any(l["lesson"] == key and (key,l["resource"]) in links for l in seed["links"]):
                continue
            row["focus"] = focus.lstrip("?")
            if focus.startswith("?"):
                row.setdefault("optional", True)
    # Different weekly assignments in the same book need separate completion.
    by_source = {}
    for link in state["links"]:
        l = lessons[link["lesson"]]
        if l.get("focus") and not l.get("optional"):
            by_source.setdefault((l["id"][0], link["resource"]), []).append(l)
    progress = {p["id"]:p for p in state["progress"]}
    for (_, rid), group in by_source.items():
        if len(group) < 2:
            continue
        for l in group:
            l["scopedResource"] = rid
            if l.get("started") or state.get("prefs",{}).get("lastLesson")==l["id"]:
                l["sectionPercent"] = progress.get(rid,{}).get("percent",0)
