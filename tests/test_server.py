import unittest, tempfile, base64, hashlib, json, sqlite3
from pathlib import Path
from fastapi.testclient import TestClient
import server


class TestHub(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        old = server.HOME
        self.addCleanup(setattr, server, "HOME", old)
        server.HOME = Path(folder.name)
        self.client = TestClient(
            server.app, base_url=server.ORIGIN, headers={"X-Hub": "1"}
        )
        self.state = self.client.get("/api/state").json()

    def save(self):
        return self.client.put("/api/state", json=self.state)

    def test_persistence_and_stale_write(self):
        self.state["progress"] = [
            dict(id=self.state["resources"][0]["id"], percent=65, last=1797291234567)
        ]
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(self.save().status_code, 409)
        self.assertEqual(server.state()["progress"], self.state["progress"])

    def test_atomic_and_cycles(self):
        self.state["courses"][0]["requires"] = ["S1"]
        self.assertEqual(self.save().status_code, 422)
        self.assertNotIn("requires", server.state()["courses"][0])
        self.state = server.state()
        self.state["links"][0]["resource"] = "unknown"
        self.assertEqual(self.save().status_code, 422)
        self.assertNotEqual(server.state()["links"][0]["resource"], "unknown")

    def test_document(self):
        data = b"%PDF-test"
        key = hashlib.sha256(data).hexdigest()
        self.state["resources"].append(
            dict(id="doc", type="PDF", title="Lecture", url="pdf:" + key)
        )
        self.state["documents"] = {key: base64.b64encode(data).decode()}
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(self.client.get("/api/pdf/" + key).content, data)
        self.state = server.state()
        self.state["resources"].pop()
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(self.client.get("/api/pdf/" + key).status_code, 404)

    def test_extension(self):
        self.state["prefs"] = {"extension": True, "threshold": 90}
        self.assertEqual(self.save().status_code, 200)
        url = "/api/extension"
        data = dict(
            action="save",
            url=self.state["resources"][0]["url"],
            position=91,
            seconds=100,
        )
        self.assertEqual(self.client.post(url, json=data).status_code, 403)
        headers = {
            "Authorization": "Bearer " + self.state["token"],
            "Origin": "chrome-extension://test",
        }
        self.assertFalse(self.client.post(url, json={**data, "action": "lookup"}, headers=headers).json()["tracking_allowed"])
        self.assertEqual(self.client.post(url, json=data, headers=headers).status_code, 422)
        self.assertEqual(server.state()["progress"], [])
        self.state = server.state()
        self.state["courses"][0]["enrolled"] = True
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(
            self.client.post(url, json=data, headers=headers).json()["percent"], 100
        )
        self.assertEqual(server.state()["progress"][0]["position"], 91)
        self.assertEqual(
            self.client.get(
                "/api/state", headers={"Origin": "https://example.org"}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                "/api/metadata", json={"url": "http://127.0.0.1/"}
            ).status_code,
            422,
        )

    def test_learning_action(self):
        l = self.state["lessons"][0]["id"]
        r = self.state["links"][0]["resource"]
        payload = {"lesson": l, "resource": r, "changes": {"started": True}}
        self.assertEqual(self.state["prefs"]["font"], 18)
        self.assertEqual(self.client.post("/api/progress", json=payload).status_code, 422)
        self.state["courses"][0]["enrolled"] = True
        self.assertEqual(self.save().status_code, 200)
        fresh = server.state()
        self.assertEqual(fresh["progress"], [])
        self.assertEqual(self.client.post("/api/progress", json={**payload, "changes": {"percent": 0}}).json(), fresh)
        result = self.client.post("/api/progress", json=payload).json()
        self.assertTrue(result["progress"][0]["started"])
        self.assertEqual(result["prefs"]["lastLesson"], l)
        result = self.client.post("/api/progress", json={**payload, "changes": {"percent": 100}}).json()
        self.assertEqual(result["progress"][0]["percent"], 0)
        self.assertEqual(result["lessons"][0]["sectionPercent"], 100)
        self.assertEqual(result["lessons"][1]["sectionPercent"], 0)

    def test_external_video_alias_and_no_enrollment_on_lookup_or_add(self):
        self.state["prefs"]["extension"] = True
        self.assertEqual(self.save().status_code, 200)
        headers = {"Authorization": "Bearer " + self.state["token"], "Origin": "chrome-extension://test"}
        def call(action, url, **kwargs):
            return self.client.post("/api/extension", json=dict(action=action, url=url, **kwargs), headers=headers)
        url = "https://youtu.be/yYX4bvQSqbo?si=TEST"
        original = next(r for r in self.state["resources"] if "yYX4bvQSqbo" in r["url"])
        self.assertEqual(call("lookup", url).json()["id"], original["id"])
        self.assertFalse(call("lookup", url).json()["tracking_allowed"])
        n = len(self.state["resources"])
        self.assertEqual(call("add", url).json()["id"], original["id"])
        self.assertEqual(len(server.state()["resources"]), n)
        self.assertEqual(server.state()["progress"], [])
        self.assertEqual(call("save", url, position=20, seconds=100).status_code, 422)
        standalone = "https://example.org/video"
        self.assertTrue(call("add", standalone, title="Video").json()["tracking_allowed"])
        self.assertEqual(server.state()["progress"], [])
        self.assertEqual(call("save", standalone, position=20, seconds=100).json()["percent"], 20)
        self.assertEqual(call("manual", standalone, percent=50).json()["percent"], 50)
        self.assertEqual(call("lookup", standalone).json()["position"], 20)

    def test_legacy_migration_preserves_genuine_progress_and_custom_text(self):
        conn = sqlite3.connect(server.HOME / "hub.sqlite")
        with conn:
            conn.execute("PRAGMA user_version=1")
            conn.execute("UPDATE courses SET data=json_remove(data,'$.enrolled')")
            conn.execute("UPDATE courses SET data=json_set(data,'$.title','My custom course') WHERE id='S0'")
            for lesson in (l for l in self.state["lessons"] if l["id"] in ("S0m0","S0m1")):
                original = server.upgrade_records.__globals__["TRANSLATIONS"]["lessons"][lesson["id"]]["title"][0]
                broken = original.encode("utf-8").decode("cp1252")
                conn.execute("UPDATE lessons SET data=json_set(data,'$.title',?,'$.started',json('true')) WHERE id=?", (broken, lesson["id"]))
            links = self.state["links"][:2]
            conn.execute("INSERT INTO progress VALUES(?,?)", (links[0]["resource"], json.dumps({"percent": 0, "last": 123})))
            conn.execute("INSERT INTO progress VALUES(?,?)", (links[1]["resource"], json.dumps({"percent": 50, "position": 30, "seconds": 60})))
            conn.execute("UPDATE settings SET prefs=?", (json.dumps({"font": 16, "lastLesson": self.state["lessons"][0]["id"]}),))
        conn.close()
        result = self.client.get("/api/state").json()
        self.assertEqual(result["prefs"]["font"], 18)
        self.assertNotIn("lastLesson", result["prefs"])
        self.assertEqual(result["courses"][0]["title"], "My custom course")
        self.assertTrue(result["courses"][0]["enrolled"])
        self.assertFalse(result["courses"][1]["enrolled"])
        self.assertEqual(result["lessons"][0]["title"], "MIT · Calculus I")
        self.assertNotIn("started", result["lessons"][0])
        self.assertEqual(len(result["progress"]), 1)
        self.assertEqual(result["progress"][0]["position"], 30)

    def test_assessment_pack_migration_keeps_attempts_and_custom_sources(self):
        from migrations.upgrade import ASSESSMENT_PACKS
        ids = ["S0Kuis bab", "S0Tes mingguan"]
        old_id, edited_id = ids
        self.state["questions"] = [
            q for q in self.state["questions"] if q["assessment"] not in ids
        ]
        for a in self.state["assessments"]:
            if a["id"] in ids:
                for k, (before, _) in ASSESSMENT_PACKS[a["id"]]["fields"].items():
                    if before is None:
                        a.pop(k, None)
                    else:
                        a[k] = before
                if a["id"] == edited_id:
                    a["url"] = "https://example.org/my-exam"
        self.state["attempts"] = [dict(id="old", assessment=old_id, snapshot=[], answers={"work":"My existing answer"}, status="In progress") | {"pass": 80}]
        self.assertEqual(self.save().status_code, 200)
        with sqlite3.connect(server.HOME / "hub.sqlite") as conn:
            conn.execute("PRAGMA user_version=2")
        actual = self.client.get("/api/state").json()
        by_id = {a["id"]: a for a in actual["assessments"]}
        self.assertTrue(by_id[old_id]["url"].endswith("/mit18_01scf10_exam1/"))
        self.assertEqual(by_id[edited_id]["url"], "https://example.org/my-exam")
        self.assertEqual(sum(q["assessment"] == old_id for q in actual["questions"]), 3)
        self.assertEqual(sum(q["assessment"] == edited_id for q in actual["questions"]), 0)
        self.assertEqual(actual["attempts"][0]["snapshot"], [])
        self.assertEqual(actual["attempts"][0]["answers"]["work"], "My existing answer")
        self.assertEqual(self.client.get("/api/state").json()["questions"], actual["questions"])

    def test_scoped_reading_and_extension_subpages(self):
        self.state["prefs"]["extension"] = True
        for c in self.state["courses"]:
            c["enrolled"] = c["id"] in ("S0", "S11", "S12")
        self.assertEqual(self.save().status_code, 200)
        headers = {"Authorization": "Bearer " + self.state["token"]}
        def visit(url, action="lookup"):
            return self.client.post("/api/extension", json=dict(url=url, action=action), headers=headers)
        root = "https://tutorial.math.lamar.edu/"
        sub = root + "Classes/CalcI/CalcI.aspx"
        self.assertEqual(visit(sub).json()["id"], visit(root).json()["id"])
        self.assertTrue(visit(sub).json()["inherited"])
        self.assertTrue(visit(sub).json()["tracking_allowed"])
        self.assertEqual(visit(root + "Classes/CalcII/CalcII.aspx").json(), {})
        self.assertEqual(visit(sub,"save").status_code, 422)
        self.assertEqual(server.state()["progress"], [])
        self.assertEqual(visit(sub,"complete").json()["percent"],100)
        self.assertEqual(visit(root).json()["percent"],100)
        lessons = {l["id"]:l for l in self.state["lessons"]}
        self.assertTrue(all(l.get("focus") for l in lessons.values()))
        self.assertTrue(lessons["S0m2"]["optional"])
        self.assertFalse(lessons["S0m1"].get("optional",False))
        shared = lessons["S11m0"]["scopedResource"]
        self.assertEqual(lessons["S12m0"]["scopedResource"],shared)
        result = self.client.post("/api/progress", json=dict(lesson="S11m0",resource=shared,changes={"percent":100})).json()
        updated = {l["id"]:l for l in result["lessons"]}
        self.assertEqual(updated["S11m0"]["sectionPercent"],100)
        self.assertFalse(updated["S12m0"].get("sectionPercent"))

    def test_link_and_unlink_external_page_without_duplicate_or_progress(self):
        self.state["prefs"]["extension"] = True
        self.assertEqual(self.save().status_code, 200)
        headers = {"Authorization": "Bearer " + self.state["token"]}
        page = "https://example.com/lessons/new-lesson"
        def action(name, url=page, **extra):
            return self.client.post("/api/extension", json=dict(action=name, url=url, **extra), headers=headers)
        brown = next(r for r in self.state["resources"] if r["title"] == "3Blue1Brown · Calculus")
        lesson = "https://www.3blue1brown.com/lessons/derivatives/"
        self.assertEqual(action("lookup", lesson).json()["id"], brown["id"])
        self.assertEqual(action("lookup").json(), {})
        self.assertIn(brown["id"], {r["id"] for r in action("find").json()["resources"]})
        linked = action("link", resource=brown["id"]).json()
        self.assertEqual(linked["id"], brown["id"])
        self.assertTrue(linked["linked"])
        self.assertTrue(linked["inherited"])
        self.assertFalse(linked["tracking_allowed"])
        self.assertEqual(action("lookup", page + "?utm_source=learning#section").json()["id"], brown["id"])
        self.assertEqual(action("link", resource="anything").status_code, 422)
        self.assertEqual(len(server.state()["resources"]), len(self.state["resources"]))
        self.assertEqual(server.state()["progress"], [])
        self.state = server.state()
        next(c for c in self.state["courses"] if c["id"] == "S0")["enrolled"] = True
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(action("save", seconds=100, position=100).status_code, 422)
        self.assertEqual(action("save", brown["url"], seconds=100, position=100).status_code, 422)
        self.assertEqual(action("manual", percent=30).json()["percent"], 30)
        self.assertEqual(action("unlink").json(), {})
        self.assertEqual(action("lookup", lesson).json()["percent"], 30)
        self.assertEqual(action("lookup").json(), {})

    def test_v4_curriculum_upgrade_keeps_work(self):
        payload = json.loads((server.ROOT/"templates/demo.json").read_text(encoding="utf8"))
        server.upgrade_focus(payload)
        payload["courses"][0].update(title="Custom calculus", enrolled=True)
        payload["progress"] = [dict(id=payload["links"][0]["resource"], percent=37)]
        payload["attempts"] = [dict(id="submitted", assessment=payload["assessments"][0]["id"],
            status="Submitted", snapshot=[], answers={"work":"Existing work"}, **{"pass":80})]
        with server.db(True) as conn:
            server.replace(conn,payload)
            conn.execute("PRAGMA user_version=4")
        after = server.state()
        self.assertEqual(after["courses"][0]["title"],"Custom calculus")
        self.assertTrue(after["courses"][0]["enrolled"])
        self.assertEqual(after["progress"],payload["progress"])
        self.assertEqual(after["attempts"],payload["attempts"])
        self.assertEqual(after["lessons"][0]["sectionPercent"],37)
        self.assertEqual(after["lessons"][1]["sectionPercent"],0)
        self.assertEqual(after,server.state())

    def test_lesson_endpoints_preserve_existing_work(self):
        original = self.state
        by_lesson = {link["lesson"]: link for link in original["links"]}
        self.assertEqual(by_lesson["S16.0.lesson"]["endpoint"],
                         "https://openintrostat.github.io/ims/data-hello.html")
        self.assertEqual(by_lesson["S31.1.lesson"]["endpoint"],
                         "https://openintrostat.github.io/ims/foundations-bootstrapping.html")
        for link in original["links"]:
            link.pop("endpoint", None)
        by_lesson["S16.0.lesson"]["endpoint"] = "https://example.com/custom"
        lesson = next(l for l in original["lessons"] if l["id"] == "S31.1.lesson")
        lesson["sectionPercent"] = 42
        original["prefs"]["extension"] = True
        with server.db(True) as conn:
            server.replace(conn, original)
            conn.execute("PRAGMA user_version=5")
        after = server.state()
        links = {link["lesson"]: link for link in after["links"]}
        self.assertEqual(links["S16.0.lesson"]["endpoint"], "https://example.com/custom")
        self.assertEqual(links["S31.1.lesson"]["endpoint"],
                         "https://openintrostat.github.io/ims/foundations-bootstrapping.html")
        self.assertEqual(next(l for l in after["lessons"] if l["id"] == lesson["id"])["sectionPercent"], 42)
        headers = {"Authorization": "Bearer " + after["token"], "Origin": "chrome-extension://test"}
        lookup = self.client.post("/api/extension", headers=headers,
                                  json={"action": "lookup", "url": "https://example.com/custom"})
        self.assertEqual(lookup.status_code, 200)
        self.assertEqual(lookup.json()["id"], links["S16.0.lesson"]["resource"])
        self.assertTrue(lookup.json()["inherited"])
        self.assertFalse(lookup.json()["video_tracking"])
        self.assertEqual(server.state(), after)
        after["links"][0]["endpoint"] = "javascript:alert(1)"
        self.state = after
        self.assertEqual(self.save().status_code, 422)

    def test_programs_and_assessments(self):
        d = self.state
        visited = set()
        for p in d["programs"]:
            terms = [s["id"] for s in d["semesters"] if s["program"] == p["id"]]
            self.assertEqual(len(terms),8)
            for term, count in zip(terms,[6,6,6,6,6,6,5,4]):
                courses = [c for c in d["courses"] if c["semester"]==term]
                self.assertEqual(len(courses),count)
                for c in courses:
                    self.assertTrue(set(c.get("requires",[])) <= visited)
                    visited.add(c["id"])
                    self.assertTrue(any(a.get("course")==c["id"] for a in d["assessments"]))
                    modules={m["id"] for m in d["modules"] if m["course"]==c["id"]}
                    self.assertTrue(any(l["module"] in modules and not l.get("optional") for l in d["lessons"]))
        self.assertEqual(len(visited),135)
        self.assertEqual(len(set(q["assessment"] for q in d["questions"])),94)
