"""Local URL matching. Never follows links or treats an arbitrary host as a course."""

import json
import re
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlsplit

BROWN = json.loads((Path(__file__).parent / "templates/3blue1brown.json").read_text(encoding="utf-8"))
VIDEO_HOSTS = {"youtube.com", "m.youtube.com", "youtube-nocookie.com", "youtu.be"}
WWW_ALIASES = {
    *VIDEO_HOSTS, "3blue1brown.com", "openstax.org", "openintro.org",
    "opentuition.com", "bayesrulesbook.com", "statsmodels.org", "pymc.io",
    "randomservices.org", "statlearning.com", "digimat.in", "khanacademy.org",
}
PREFIX_SCOPES = {
    "ocw.mit.edu": r"/courses/[^/]+(?:/pages/[^/]+)?",
    "khanacademy.org": r"/math/[^/]+",
    "opentuition.com": r"/acca/[a-z]+(?:/[^/]+)*",
    "otexts.com": r"/fpp3",
    "openintrostat.github.io": r"/ims",
    "randomservices.org": r"/random",
    "eng.libretexts.org": r"/Bookshelves/[^/]+/[^/]+",
    "hastie.su.domains": r"/ElemStatLearn",
    "matheusfacure.github.io": r"/python-causality-handbook",
    "pymc.io": r"/projects/examples/en/[^/]+",
    "hec.usace.army.mil": r"/software/hec-(?:ras|hms)",
    "github.com": r"/[^/]+/[^/]+",
    "engineeringmechanicsoer.github.io": r"/(?:StrengthBook|StrengthOfMaterialsExercises)",
}
BOOK_ROOTS = {
    "r4ds.hadley.nz", "adv-r.hadley.nz", "mixtape.scunning.com",
    "engineeringstatics.org",
}


def parts(url):
    p = urlsplit(url)
    host = p.netloc.lower()
    if host.startswith("www.") and host[4:] in WWW_ALIASES:
        host = host[4:]
    # Decode escaped punctuation, but not encoded path separators.
    path = "/".join(
        unquote(x) if not re.search(r"%2f|%5c", x, re.I) else x
        for x in p.path.split("/")
    ).rstrip("/") or "/"
    return p, host, path, parse_qsl(p.query, keep_blank_values=True)


def identity(url):
    p, host, path, params = parts(url)
    query = dict(params)
    if host in VIDEO_HOSTS:
        match = re.fullmatch(r"/(?:shorts|embed|live)/([A-Za-z0-9_-]{11})", path)
        video = match[1] if match else (
            path[1:] if host == "youtu.be" else query.get("v", "") if path == "/watch" else ""
        )
        if re.fullmatch(r"[A-Za-z0-9_-]{11}", video):
            return ("youtube", video)
        if path == "/playlist" and re.fullmatch(r"[A-Za-z0-9_-]+", query.get("list", "")):
            return ("youtube-list", query["list"])
        channel = re.fullmatch(r"/(@[^/]+)(?:/(?:featured|videos|playlists|streams|shorts))?", path)
        if channel:
            return ("youtube-channel", channel[1].lower())
    if host == "3blue1brown.com":
        topic = path.removeprefix("/topics/") if path.startswith("/topics/") else query.get("topic") if path == "/" else None
        if topic in BROWN:
            return ("brown-topic", topic)
    query = tuple(sorted((k, v) for k, v in params if
                         not k.lower().startswith("utm_") and k.lower() not in {"fbclid", "gclid", "msclkid"}))
    # Section anchors may be part of the same page; leave fragment-based app routes intact.
    route_fragment = p.fragment if p.fragment.startswith(("/", "!", "?")) else ""
    return (p.scheme, host, path, query, route_fragment)


def course_match(saved, visited):
    """A positive specificity score means visited belongs to the saved course, not the same media."""
    _, a_host, a, a_q = parts(saved)
    _, b_host, b, b_q = parts(visited)
    if any(x in (".", "..") for x in b.split("/")):
        return 0
    group = identity(saved)
    if group[0] == "brown-topic":
        series = BROWN[group[1]]
        lesson = b.removeprefix("/lessons/") if b.startswith("/lessons/") else ""
        if b_host == "3blue1brown.com" and lesson in series["lessons"]:
            return 100
        target = identity(visited)
        if target == ("youtube-list", series["playlist"]) or (
            target[0] == "youtube" and target[1] in series["videos"]
        ):
            return 100
    if a_host == "openintro.org" and a == "/go" and dict(a_q).get("id") == "ims_online":
        if b_host == "openintrostat.github.io" and (b == "/ims" or b.startswith("/ims/")):
            return 100
    if a_host != b_host:
        return 0
    if a_host == "tutorial.math.lamar.edu" and a == "/" and b.lower().startswith(
        ("/classes/calci/", "/problems/calci/", "/practice/calci/")
    ):
        return 100
    if a_host in PREFIX_SCOPES and not a_q and re.fullmatch(PREFIX_SCOPES[a_host], a) and b.startswith(a + "/"):
        return 100 + len(a)
    if a_host in BOOK_ROOTS and a == "/" and b.endswith(".html"):
        return 50
    if a_host == "online.stat.psu.edu":
        course = re.fullmatch(r"(/stat\d+)(?:/index(?:\.html)?)?", a)
        if course and (b == course[1] or b.startswith(course[1] + "/")):
            return 100
    if a_host in {"amrita.digimat.in", "digimat.in"}:
        lecture = r"(/nptel/courses/video/\d+)/L\d+\.html"
        start, end = re.fullmatch(lecture, a), re.fullmatch(lecture, b)
        if start and end and start[1] == end[1]:
            return 100
    if a_host == "docs.qgis.org":
        folder = r"/(?:latest|testing|\d+(?:\.\d+)*)/en/docs/training_manual"
        if re.fullmatch(folder, a) and re.match(folder + r"(?:/|$)", b):
            return 100
    if a_host == "scikit-learn.org" and a == "/stable/user_guide.html" and b.startswith("/stable/modules/"):
        return 100
    if a_host == "statsmodels.org" and a == "/stable/tsa.html" and b.startswith("/stable/generated/statsmodels.tsa."):
        return 100
    if a_host == "openseespydoc.readthedocs.io" and a == "/" and re.match(r"/en/(?:latest|stable)(?:/|$)", b):
        return 100
    if a_host == "bayesrulesbook.com" and a == "/" and re.match(r"/chapter-\d+(?:-|$)", b):
        return 100
    if a_host == "openstax.org":
        book = re.fullmatch(r"(/books/[^/]+/pages)/([^/]+)", a)
        if book and b.startswith(book[1] + "/"):
            slug = b.removeprefix(book[1] + "/")
            number = re.match(r"(\d+)-", slug)
            if book[1].endswith("/principles-financial-accounting/pages"):
                if number:
                    chapter = int(number[1])
                    if book[2] == "preface" and 1 <= chapter <= 5:
                        return 100
                    if book[2] == "6-why-it-matters" and 6 <= chapter <= 16:
                        return 100
                    if book[2] == f"{chapter}-why-it-matters":
                        return 120
            elif book[2] in {"preface", "1-why-it-matters"}:
                return 100
    return 0


def resolve(url, records, owner_url=None, section_links=()):
    """Return (resource, match mode) without guessing among equal matches."""
    key = identity(url)
    for row in records:
        if row["url"] == url:
            return row, "exact"
    same = [row for row in records if identity(row["url"]) == key]
    if same:
        return (same[0], "equivalent") if len(same) == 1 else (None, "ambiguous")
    manual = [
        row for row in records if any(identity(alias) == key for alias in row.get("pageAliases", []))
    ]
    if manual:
        return (manual[0], "linked") if len(manual) == 1 else (None, "ambiguous")
    section_ids = {rid for rid, endpoint in section_links if endpoint and identity(endpoint) == key}
    sections = [row for row in records if row.get("id") in section_ids]
    if sections:
        return (sections[0], "section") if len(sections) == 1 else (None, "ambiguous")
    scores = [(course_match(row["url"], url), row) for row in records]
    best = max((score for score, _ in scores), default=0)
    if best:
        matches = [row for score, row in scores if score == best]
        return (matches[0], "section") if len(matches) == 1 else (None, "ambiguous")
    # The popup can read the uploader link from the video page itself. A
    # registered channel is a collection, never a direct video playback match.
    if key[0] == "youtube" and owner_url:
        owner = identity(owner_url)
        if owner[0] == "youtube-channel":
            channels = [row for row in records if identity(row["url"]) == owner]
            if channels:
                return (channels[0], "section") if len(channels) == 1 else (None, "ambiguous")
    return None, "unmatched"
