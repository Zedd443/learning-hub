# Learning Hub

A single-user local learning workspace for external courses, reading and assessments. The interface and all bundled curricula are in English, with a default 18 px reading size. No subscription, API key or cloud account is needed to run it.

## Install

Use Python 3.11–3.13 and Node.js 22.12+ with npm. From the repository directory on Windows PowerShell:

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
npm run build
.\.venv\Scripts\python.exe server.py
```

On macOS or Linux:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci
npm run build
.venv/bin/python server.py
```

Open **http://127.0.0.1:8765**. On future launches run only the last command. Rebuild after frontend changes. The server accepts that exact loopback address. The mobile layout works at narrow widths. The server is intentionally local to the machine running Python. External materials need internet access.

## First session

- Statistics, Accounting and Civil Engineering each have eight self-paced semesters (6, 6, 6, 6, 6, 6, 5 and 4 courses). The 24-hour course budgets are estimates including practice, not university credits. These are independent study plans, not accredited degrees. Prerequisites describe dependencies, not a mandatory sequence.
- Each new course combines two guided topics with applied work. Use the topic name to find the relevant section of a shared book. Most new courses have a short original auto-scored calculation, followed by a manually assessed task with a rubric. A checkpoint is not a complete exam. Older linked exams can require self-grading. Provider availability and login requirements vary.
- In My Curriculum open a program and expand a semester. Preview any course or lesson without changing progress. Choose Enroll explicitly, then select Start learning, play a compatible video, turn a PDF page, or save manual progress. Unenroll hides the course from active learning without deleting its progress. Use Add Course to create a course. Drag a summary to reorder siblings or use Move up/down. Edit an item to change its parent. Prerequisites are advisory and cycles are rejected.
- Add Resource accepts a URL or local PDF. Metadata uses public HTML tags and YouTube oEmbed. It may fail on dynamic, protected or offline pages. Fill remaining fields manually. Edit the existing resource to associate multiple lessons or change supplementary status. Lessons also offer Attach from library.
- A lesson with required resources completes when all are complete. Other lessons have a manual toggle. Course/module percentages count completed required lessons. A course requires all required materials, a passing latest attempt for every course/module assessment, and objective review. Submitted work still needs a score. Program and semester percentages count completed required courses and passed semester exams. Section marks are separate from whole-resource extension progress. Program deletes remove subtrees and dependent assessments/attempts. Library resources remain until explicitly deleted.
- Continue learning resumes a recent incomplete resource. PDF.js saves page changes, and HTML5 or supported YouTube players save compatible playback. The threshold applies to video position. Other websites open in a new tab. Cross-origin PDF restrictions can prevent embedded previews. Use Open original or import a legally accessible local copy.
- Assessment editors accept a parent, questions, instructions, due date, pass mark and external URL. Choices require exact key text. Auto-grading gives equal weight to each keyed objective question and ignores case/outer spaces for short text. A mixed, unkeyed or external submission requires manual scoring of the entire attempt. Type and leave the answer field to save before closing. Previous attempts keep the original questions.
- Bookmark items from their toolbar. Edit the bookmark icon to change folder or comma-separated tags. Delete from Bookmarks to remove the reference.

## Data and transfer

SQLite lives in `data/hub.sqlite`. Set `HUB_DATA` to a different directory before launching to select another storage location. In PowerShell use `$env:HUB_DATA = "D:\LearningHub"`. Export a backup before changing directories and restore it there. Protect backups as personal data. They contain local documents, responses and answer keys.

Settings exports structured JSON. Use the upload icon or Settings to import. Full backups replace all records after confirmation and rotate pairing credentials. Other exports merge by stable ID, preserving existing definitions. Progress imports update matching progress records. Back up before upgrading. On first use, version 5 expands intact bundled programs, retaining enrollment and attempts. Programs with deleted or moved original courses or conflicting IDs are skipped. Older backups may be upgraded on restore. Completion percentages are recalculated. Keep one editing tab active. A stale write returns a conflict instead of overwriting newer changes. Reload before retrying.

Templates:
- `templates/demo.json` — baseline for the starter curriculum. Import into an empty workspace to restore the expanded curriculum. Keep its resource order stable: numeric source references in `migrations/005_plan.txt` index this file, not the live database.
- `templates/resources.csv` and `templates/resources.json` — bulk resource examples. Use an exported lesson ID in the optional lesson column. HTTP(S) URLs are required. Existing URLs reuse the saved item.
- `templates/questions.json` — two-question bank and parent records. Assign unique IDs for new rows and retain reference IDs.

## Updating an existing installation

Stop the server, back up your data from Settings, run `git pull` and `npm run build`, then restart the server. The schema v2 migration repairs incorrectly decoded UTF-8 and translates untouched starter fields, sets the default reading size to 18 px, and removes zero-progress browsing artifacts. It preserves resource IDs, URLs, user-edited titles, saved progress, bookmarks and assessment attempts. Since old versions did not record enrollment, existing courses are enrolled only where recorded study activity indicates work. Review enrollment in My Curriculum. There is no need to delete the database.

If the browser extension was already installed, reload it from the browser's extensions page and refresh any open learning pages.

## Optional Chromium companion (v1.1)

1. In Settings enable local pairing and copy the key. Open chrome://extensions or edge://extensions, enable Developer mode and Load unpacked from `extension/`.
2. Open a learning site, paste the key in the popup and pair. Open a registered resource or use Add to library to register the current page without starting progress. The same YouTube video is recognized across watch, short and share URLs. Attach it to a lesson if needed. A linked resource requires at least one associated course to be enrolled; unassigned library items can be tracked separately.
3. Choose Enable auto-resume on this site separately on each trusted site. Allow the requested site permission. The extension checks the top document's accessible HTML5 video, resumes the saved position when appropriate and saves during playback about every five seconds or on pause/end. Opening a paused page alone does not start progress. YouTube ads are ignored.
4. For articles, external course pages and unsupported video players, use Start learning, Save percentage, or Mark as completed in the popup. Save video position is available on accessible video pages. The app refreshes saved progress every five seconds while visible and on return to the tab. Keep the local Python server running. Revoke site access from the browser and rotate the key in Settings as needed.

The extension talks only to the loopback endpoint. Site permission allows URL lookups on that site. No unregistered URL history is stored. Protected players, cross-origin frames, dynamic URL variants and ads can affect recognition. Register individual lesson or video pages rather than expecting a whole course homepage to track all subpages. This does not import external provider accounts, watch history or quiz grades. Use the built-in YouTube player for individual video links where embedding is allowed. No attempt is made to bypass provider controls.

## Architecture and tests

React with Vite, local Inter fonts, Lucide, Papa Parse and PDF.js. The frontend uses JavaScript modules and CSS. FastAPI serves the built files, metadata and SQLite via Python's sqlite3 driver. The application's normalized relationships and indexes are in migrations/001.sql. Extra descriptive fields are JSON per record. The initial migration and baseline seed run on an empty database. Local PDFs use SHA-256 keys. Search filters the loaded personal catalog in memory. Full-state commits use a version check and a single SQLite transaction, making this suitable for personal catalogs. Large transfers and backups require memory proportional to their size.

- GET /api/state reads the local snapshot and private pairing configuration. PUT /api/state validates and commits the edited snapshot.
- POST /api/metadata looks up a public URL. GET /api/pdf/{hash} returns a saved document.
- POST /api/progress applies individual learning actions atomically. POST /api/extension accepts a paired bearer key with lookup, add, save, start, manual and complete actions. All writes require X-Hub: 1. Keep the service on loopback.

Run `npm test` and `python -m unittest discover -s tests` using the installed environment. The Python suite uses temporary databases. Run `npm run build` to check the production bundle.


## Built-in assessment grading

Eight starter assessments use 26 numbered checkpoints, with at least one pack in each curriculum. The Calculus and Engineering Mathematics packs point to distinct MIT OCW 18.01SC Exam 1 and Exam 2 document pages. Linear Algebra and R uses selected linear algebra checkpoints from MIT 18.06 Exam 1 and Exam 2; the packs do not grade R work. Accounting uses selected inventory exercises from OpenStax *Principles of Accounting, Volume 1: Financial Accounting*, chapter 10 (Mitchell Franklin, Patty Graybeal, and Dixon Cooper; [free access](https://openstax.org/books/principles-financial-accounting/pages/1-why-it-matters)). The multiple-choice answers match the published key. Exercise Set A numeric keys were calculated from the original inputs and are not official OpenStax keys.

Open the linked source and use the question numbers shown by the app. The original exam documents and question text are not bundled. Grading covers only the selected answers; it does not award credit for working, interpret symbolic equations, or grade the entire source document. Numeric inputs accept decimal values, simple fractions, and scientific notation. Official solutions, where available, are linked in the attempt after submission. The remaining assessments retain their existing external links and manual grading.

Schema migration v3 updates only unedited starter entries without a user question bank. Existing submissions and in-progress attempts are preserved. An earlier attempt with no question snapshot can be submitted as notes; choose New attempt to load the new checkpoints.

## Guided learning path

Choose a semester tab to see weeks, materials, quizzes, weekly tests and cumulative assessments together. Enroll opens the first pending required lesson, or an assessment if no required lesson remains. Opening a page does not start an attempt. A submitted manual task can advance to objective review without being marked passed. Objective review is a learner confirmation, not a calculated grade. Use Manage syllabus for the hierarchy editor.

The v4 upgrade maps a study focus to the original lessons and retains alternate explanations as optional references. Optional resources do not count toward required-material percentages. When a book serves multiple weeks within one program, mark the assigned section in the lesson itself. The extension tracks the shared resource, not the individual section. Exact URL matches take precedence over inherited matches for supported Paul’s Calculus I and MIT course pages. Subpage tracking is manual to avoid completing a whole course by playing one video. Reload the extension and refresh existing tabs after updating.

### External pages and redirected materials

The companion recognizes the two 3Blue1Brown topic redirects, series lesson pages, playlist URLs, and the listed YouTube video IDs in `templates/3blue1brown.json`. It also recognizes course or book sections on supported providers, including OpenIntro IMS, Penn State STAT, OpenStax, FPP3, MIT OCW, OpenTuition, QGIS, and NPTEL. Exact saved URLs take priority over broader course matches. For a YouTube video not listed in a series, the popup can match an explicitly saved channel when it can read the uploader’s handle on the page.

If a page is still unmatched, use **Link to a saved resource** in the popup, search by title or site, and choose the owning resource. **Remove page link** removes only the alias; neither action changes progress. **Add as a new resource** is for genuinely separate material. Linked subpages use manual progress for their parent; auto-resume is disabled for linked subpages and collection URLs such as the 3Blue1Brown topics and YouTube channels/playlists. A whole domain, unrelated topics, and ambiguous mappings are not automatically assigned. Reload the extension after upgrading to v1.3.
