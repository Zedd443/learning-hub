import unittest, tempfile, base64, hashlib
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
