# PG Zoology Planner

A public UI (`site/`) that reads and writes private data through a Google Apps Script web app. The repo holds no student or schedule data.

## Layout

| Path | Public? | What it is |
|---|---|---|
| `site/` | yes | Static UI: calendar, day order, events, syllabus, attendance |
| `backend/Code.gs` | yes (logic only) | Apps Script API backed by a Google Sheet |
| `private/seed.gs` | **no (git-ignored)** | Timetable, syllabus and student roll, loaded once into the Sheet |

## Setup

1. Create a Google Sheet, for example "PG Zoology Planner Data".
2. Extensions > Apps Script. Create two files: paste `backend/Code.gs` into `Code.gs` and `private/seed.gs` into `seed.gs`.
3. Run `setup()` once. Authorise when asked. Open the execution log and copy the `API_TOKEN` value.
4. Run `seedData()` once to load courses, timetable, syllabus and students.
5. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. Copy the `/exec` URL.
6. Put that URL into `site/config.js` (`apiUrl`), or type it into the Connection panel in the browser.
7. Open `site/index.html` (or host the `site/` folder, for example on GitHub Pages). Enter the URL and token in Connection.

## Day order

Each semester starts at day order 1 on its first working day and advances by one on every later working day (Mon to Fri, not a listed holiday), wrapping 6 to 1. Day orders stop after the last working day of the even semester (5 Apr 2027). The winter break (26 Dec 2026 to 3 Jan 2027) is non-working.

## Changing things

* Holidays, semester windows, and academic dates live at the top of `backend/Code.gs`.
* After changing the backend code, use Deploy > Manage deployments > Edit > New version so the URL keeps working.
* To add a course, add a row to the `courses` sheet and its timetable rows to `timetable`.
