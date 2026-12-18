"""Lesson-specific destinations, without duplicating sources or changing progress IDs."""
import json
from pathlib import Path

ENDPOINTS = json.loads(Path(__file__).with_name("006_endpoints.json").read_text(encoding="utf-8"))


def upgrade_endpoints(state):
    lessons = {row["id"]: row for row in state["lessons"]}
    resources = {row["id"]: row for row in state["resources"]}
    for link in state["links"]:
        spec = ENDPOINTS.get(link["lesson"])
        if not spec or "endpoint" in link:
            continue
        original, focus, endpoint = spec
        lesson = lessons.get(link["lesson"], {})
        resource = resources.get(link["resource"], {})
        if resource.get("url") == original and lesson.get("focus", "") == focus:
            link["endpoint"] = endpoint
