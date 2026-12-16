"""Expand the bundled v4 outlines without replacing user work."""
import json
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).parent
BOOKS = {
    "py": ("Python tutorial", "https://docs.python.org/3/tutorial/"),
    "sql": ("PostgreSQL tutorial", "https://www.postgresql.org/docs/current/tutorial.html"),
    "oct": ("GNU Octave manual", "https://docs.octave.org/latest/"),
    "calc": ("Calc Guide · Formulas", "https://books.libreoffice.org/en/CG24/CG2408-FormulasAndFunctions.html"),
}
for code, slug in {"micro":"principles-microeconomics-3e", "macro":"principles-macroeconomics-3e",
                   "biz":"introduction-business", "chem":"chemistry-2e"}.items():
    BOOKS[code] = (slug.replace("-", " ").title(), f"https://openstax.org/books/{slug}/pages/1-introduction")


def expand(state):
    seed = json.loads((HERE.parent/"templates/demo.json").read_text(encoding="utf8"))
    original = {c["id"]: c for c in seed["courses"]}
    courses = {c["id"]: c for c in state["courses"]}
    terms = {s["id"]: s for s in state["semesters"]}
    catalog = {r["url"]: r for r in state["resources"]}
    used = {row["id"] for rows in state.values() if isinstance(rows, list)
            for row in rows if isinstance(row, dict) and "id" in row}
    plan = (HERE/"005_plan.txt").read_text(encoding="utf8").splitlines()

    def source(key):
        if key.isdigit():  # Indices refer only to the frozen v1 catalog.
            r = seed["resources"][int(key)]
            title, url = r["title"], r["url"]
        else:
            title, url = BOOKS[key]
        if url not in catalog:
            rid = "plan-" + key
            while rid in used:
                rid += "-"
            used.add(rid)
            catalog[url] = dict(id=rid, title=title, url=url, type="Textbook",
                                institution=urlsplit(url).hostname, demo=True)
            state["resources"].append(catalog[url])
        return catalog[url]

    for program in state["programs"]:
        p = program["id"]
        if not program.get("demo") or p not in ("S", "C", "A"):
            continue
        # Do not rebuild deleted, moved or partially imported programs.
        old = [c for c in original.values() if c["id"].startswith(p)]
        if any(c["id"] not in courses or not courses[c["id"]].get("demo")
               or courses[c["id"]]["semester"] != c["semester"]
               or terms[c["semester"]]["program"] != p for c in old):
            continue
        reserved = {f"{p}{i}" for i in range(16,45)}
        if any(f"{p}s{i}" in used for i in range(4,8)) or any(
                item.split(".",1)[0] in reserved for item in used):
            continue
        if p == "S":
            calculus(state)
        preserve_graph = any(courses[c["id"]].get("requires", []) != c["requires"] for c in old)
        if program.get("duration") == "16 weeks · 384 h":
            program["duration"] = "8 semesters · 1,080 h"
        for i in range(8):
            sid = f"{p}s{i}"
            if sid not in terms:
                terms[sid] = dict(id=sid, program=p, title=f"Semester {i+1}")
                state["semesters"].append(terms[sid])
            if terms[sid].get("duration", "4 weeks") == "4 weeks":
                terms[sid]["duration"] = f"{[144,144,144,144,144,144,120,96][i]} h"
        ordered = []
        for line in plan:
            if line.startswith("#"):
                semester = f"{line[2]}s{int(line[3])-1}"
                continue
            if not line.startswith(p):
                continue
            header, *fields = line.split("|")
            cid, *deps = header.split()
            if not fields:
                c = courses[cid]
                c["semester"] = semester
                if not preserve_graph:
                    c["requires"] = deps
                if c.get("institution") == original[cid]["institution"]:
                    c.pop("institution")
                for m in state["modules"]:
                    if m["id"] == cid+"m" and m["title"] == f"Week {int(cid[1:])+1} · {original[cid]['title']}":
                        m["title"] = c["title"]
                for a in state["assessments"]:
                    if a.get("course") == cid and a.get("instructions") == "Complete a new exam set covering the previous four weeks.":
                        a["instructions"] = "Select a fresh exam set covering the material studied so far. Record the problems and your score."
            else:
                title, first, second, task, prompt, answer = fields
                c = dict(id=cid, title=title, semester=semester, requires=deps,
                         subject=program["title"], duration="24 h", demo=True, enrolled=False,
                         objectives=task, description=" · ".join(x.split(":",1)[1] for x in (first, second)))
                courses[cid] = c
                for j, unit in enumerate((first, second, "work:"+task)):
                    key, focus = unit.split(":", 1)
                    mid = f"{cid}.{j}"
                    lid = mid+".lesson"
                    state["modules"].append(dict(id=mid, course=cid, title=focus, duration="8 h"))
                    lesson = dict(id=lid, module=mid, focus=focus, title="Applied work", duration="8 h")
                    if key != "work":
                        r = source(key)
                        lesson.update(title=r["title"], scopedResource=r["id"])
                        state["links"].append(dict(id=mid+".link", lesson=lid, resource=r["id"]))
                    state["lessons"].append(lesson)
                if answer != "manual":
                    aid = cid+".check"
                    state["assessments"].append(dict(id=aid, course=cid, title="Checkpoint · "+title,
                        instructions="Original practice question. This checks the calculation only.",
                        duration="10 min", type="Numeric answer", demo=True, **{"pass": 100}))
                    state["questions"].append(dict(id=aid+".q", assessment=aid, title=prompt,
                        type="Numeric answer", answer=answer, tolerance=0.000001))
                state["assessments"].append(dict(id=cid+".lab", course=cid, title="Applied assessment · "+title,
                    instructions=(prompt if answer=="manual" else task) +
                    " Submit your work and reasoning. Self-grade out of 100: method and assumptions (30), "
                    "correctness and evidence (40), independent check (20), clear interpretation (10).",
                    duration="60 min", type="Practical assignment", demo=True, **{"pass": 70}))
            ordered.append(c)
        ids = {c["id"] for c in ordered}
        index = next(i for i,c in enumerate(state["courses"]) if c["id"] in ids)
        state["courses"] = [c for c in state["courses"] if c["id"] not in ids]
        state["courses"][index:index] = ordered


def calculus(state):
    """Keep the original bookmark and split the full course into OCW units."""
    lesson = next((l for l in state["lessons"] if l["id"] == "S0m0"), None)
    if not lesson or lesson["module"] != "S0m" or lesson.get("focus") != "Limits, derivatives, integrals and Taylor series":
        return
    rid = next((a["resource"] for a in state["links"] if a["lesson"] == lesson["id"]), None)
    root = "https://ocw.mit.edu/courses/18-01sc-single-variable-calculus-fall-2010/"
    if not any(r["id"] == rid and r["url"] == root for r in state["resources"]):
        return
    if any(r["id"].startswith("S0.unit") for t in ("lessons","links","modules") for r in state[t]):
        return
    pct = next((r["percent"] for r in state["progress"] if r["id"] == rid), 0)
    lesson.update(focus="Limits and differentiation", scopedResource=rid, sectionPercent=pct,
                  sectionPath="1.-differentiation")
    multi = next((l for l in state["lessons"] if l["id"]=="S0m1" and l["module"]=="S0m"), None)
    if multi:
        multi["module"]="S0.unit6"
    pos = state["lessons"].index(lesson)+1
    mod = next(i for i,m in enumerate(state["modules"]) if m["id"] == lesson["module"])
    if multi:
        state["modules"].insert(mod+1, dict(id="S0.unit6",course="S0",title="Multivariable calculus"))
    for i, (focus, slug) in enumerate([
        ("Optimization and related rates", "applications-of-differentiation"),
        ("Definite integrals and the fundamental theorem", "the-definite-integral-and-its-applications"),
        ("Substitution and integration by parts", "techniques-of-integration"),
        ("Improper integrals and Taylor series", "exploring-the-infinite"),
    ], 2):
        uid = f"S0.unit{i}"
        state["modules"].insert(mod+i-1, dict(id=uid, course="S0", title=focus))
        state["lessons"].insert(pos+i-2, dict(id=uid, module=uid, focus=focus, title="MIT · Calculus I",
            scopedResource=rid, sectionPercent=100 if pct==100 else 0, sectionPath=f"unit-{i}-{slug}"))
        state["links"].append(dict(id=uid, lesson=uid, resource=rid))
