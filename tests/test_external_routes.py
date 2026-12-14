import json
import unittest
from pathlib import Path

from external_routes import BROWN, resolve

SEED = json.loads((Path(__file__).parents[1] / "templates/demo.json").read_text(encoding="utf-8"))
RESOURCES = SEED["resources"]


class TestExternalRoutes(unittest.TestCase):
    def assert_points_to(self, url, saved, mode="section"):
        row, match = resolve(url, RESOURCES)
        self.assertIsNotNone(row, url)
        self.assertEqual(row["url"], saved, url)
        self.assertEqual(match, mode, url)

    def test_every_saved_catalog_url_is_recognized_without_a_duplicate(self):
        self.assertGreaterEqual(len(RESOURCES), 148)
        for row in RESOURCES:
            with self.subTest(source=row["title"]):
                self.assert_points_to(row["url"], row["url"], "exact")

    def test_brown_topics_website_lessons_playlists_and_videos(self):
        for topic, series in BROWN.items():
            parent = f"https://www.3blue1brown.com/topics/{topic}"
            self.assert_points_to(f"https://www.3blue1brown.com/?topic={topic}&utm_source=test", parent, "equivalent")
            for slug in series["lessons"]:
                self.assert_points_to(f"https://www.3blue1brown.com/lessons/{slug}/", parent)
            self.assert_points_to(f"https://www.youtube.com/playlist?list={series['playlist']}", parent)
            for video in series["videos"]:
                self.assert_points_to(f"https://www.youtube.com/watch?v={video}&list={series['playlist']}&t=10", parent)
                self.assert_points_to(f"https://youtu.be/{video}?si=example", parent)
        self.assertEqual(resolve("https://www.3blue1brown.com/", RESOURCES), (None, "unmatched"))
        self.assertEqual(resolve("https://www.3blue1brown.com/lessons/neural-networks/", RESOURCES), (None, "unmatched"))
        spoof = "https://www.youtube.com/watch?v=xxxxxxxxxxx&list=" + BROWN["calculus"]["playlist"]
        self.assertEqual(resolve(spoof, RESOURCES), (None, "unmatched"))

    def test_course_chapters_provider_redirects_and_same_subject_boundary(self):
        for url, parent in [
            ("https://openintrostat.github.io/ims/intro.html", "https://www.openintro.org/go/?id=ims_online"),
            ("https://online.stat.psu.edu/stat414/Lesson04", "https://online.stat.psu.edu/stat414/"),
            ("https://online.stat.psu.edu/stat501/Lesson01", "https://online.stat.psu.edu/stat501/index"),
            ("https://otexts.com/fpp3/expsmooth.html", "https://otexts.com/fpp3/"),
            ("https://r4ds.hadley.nz/data-transform.html", "https://r4ds.hadley.nz/"),
            ("https://amrita.digimat.in/nptel/courses/video/105104101/L02.html", "https://amrita.digimat.in/nptel/courses/video/105104101/L01.html"),
            ("https://openstax.org/books/principles-financial-accounting/pages/2-1-describe-the-income-statement-statement-of-owners-equity-balance-sheet-and-statement-of-cash-flows-and-how-they-interrelate", "https://openstax.org/books/principles-financial-accounting/pages/preface"),
            ("https://openstax.org/books/principles-financial-accounting/pages/10-exercise-set-a", "https://openstax.org/books/principles-financial-accounting/pages/6-why-it-matters"),
            ("https://docs.qgis.org/testing/en/docs/training_manual/basic_map/index.html", "https://docs.qgis.org/latest/en/docs/training_manual/"),
            ("https://eng.libretexts.org/Bookshelves/Civil_Engineering/Structural_Analysis_(Udoeyo)/01%253A_Chapters/1.01%253A_Introduction_to_Structural_Analysis", "https://eng.libretexts.org/Bookshelves/Civil_Engineering/Structural_Analysis_%28Udoeyo%29"),
            ("https://opentuition.com/acca/fa/notes/episode/", "https://opentuition.com/acca/fa/notes/"),
            ("https://www.khanacademy.org/math/statistics-probability/displaying-describing-data", "https://www.khanacademy.org/math/statistics-probability"),
            ("https://www.pymc.io/projects/examples/en/latest/blog/tag/regression.html", "https://www.pymc.io/projects/examples/en/latest/"),
            ("https://scikit-learn.org/stable/modules/linear_model.html", "https://scikit-learn.org/stable/user_guide.html"),
        ]:
            with self.subTest(url=url):
                self.assert_points_to(url, parent)
        for unrelated in [
            "https://otexts.com/fpp2/arima.html",
            "https://online.stat.psu.edu/stat999/Lesson01",
            "https://amrita.digimat.in/nptel/courses/video/123456789/L02.html",
            "https://docs.qgis.org/latest/en/docs/user_manual/index.html",
            "https://openstax.org/books/psychology-2e/pages/1-introduction",
            "https://www.khanacademy.org/math/algebra",
            "https://r4ds.hadley.nz.other.example/data-transform.html",
        ]:
            self.assertEqual(resolve(unrelated, RESOURCES), (None, "unmatched"), unrelated)

    def test_exact_video_overrides_series_and_deeper_scope_overrides_root(self):
        video = {"id": "one-video", "url": "https://www.youtube.com/watch?v=WUvTyaaNkzM"}
        url = "https://youtu.be/WUvTyaaNkzM"
        self.assertEqual(resolve(url, [*RESOURCES, video]), (video, "equivalent"))
        self.assert_points_to(
            "https://opentuition.com/acca/fa/notes/?utm_source=test#financial-statements",
            "https://opentuition.com/acca/fa/notes/",
            "equivalent",
        )

    def test_ambiguous_aliases_do_not_guess(self):
        rows = [{"url":"https://openstax.org/books/abc/pages/preface"},
                {"url":"https://www.openstax.org/books/abc/pages/preface"}]
        self.assertEqual(resolve("https://openstax.org/books/abc/pages/1-introduction",rows), (None, "ambiguous"))

    def test_uploader_hint_can_link_a_video_but_cannot_override_its_registered_series(self):
        owner = "https://www.youtube.com/@StatQuest/videos"
        self.assertEqual(resolve("https://example.com/video",RESOURCES,owner), (None,"unmatched"))
        row, mode = resolve("https://www.youtube.com/watch?v=xxxxxxxxxxx", RESOURCES, owner)
        self.assertEqual(row["title"],"StatQuest")
        self.assertEqual(mode,"section")
        row, mode = resolve("https://www.youtube.com/watch?v=WUvTyaaNkzM", RESOURCES, owner)
        self.assertEqual(row["title"],"3Blue1Brown · Calculus")
        self.assertEqual(mode,"section")
