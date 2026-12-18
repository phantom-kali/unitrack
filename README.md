# UniTrack — University Assignments, CATs & Exams Tracker

A clean, mobile-and-desktop responsive web application for tracking university academic years (1–4+), semesters (2–3 per year), units (code, title, lecturer), and coursework assessments (Assignments, CATs, and End-of-Semester Exams) with deadlines, delivery modes (`Online`, `Takeaway`, `Sit-In`), and persistent file uploads.

## Access Model
- **Students / Viewers**: No account needed — view all academic years, semesters, units, upcoming deadlines, instructions, and download uploaded files directly.
- **Class Reps**: Sign in to manage Courses, Academic Years, Semesters, Units, Assessments (upload/edit/delete), and create additional Class-Rep accounts.

## Local Development
```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m app.seed
.venv/bin/uvicorn app.main:app --reload --port 8000
```

## Running Tests
```bash
.venv/bin/pytest -v
```
