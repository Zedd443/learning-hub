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
        self.state["courses"][0]["requires"] = [self.state["courses"][1]["id"]]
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
        self.assertEqual(result["progress"][0]["percent"], 100)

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
            for lesson in self.state["lessons"][:2]:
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
