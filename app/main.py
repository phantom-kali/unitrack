import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from .auth import (
    create_session_token,
    get_optional_user,
    hash_password,
    require_class_rep,
    verify_password,
)
from .config import ALLOWED_EXTENSIONS, MAX_UPLOAD_BYTES, SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS
from .database import Base, engine, get_db
from .models import AcademicYear, Assessment, Course, Semester, Unit, User
from .schemas import (
    AcademicYearCreate,
    AcademicYearUpdate,
    CourseCreate,
    CourseUpdate,
    LoginRequest,
    SemesterCreate,
    SemesterUpdate,
    UnitCreate,
    UnitUpdate,
    UserCreate,
)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
VALID_TYPES = {"assignment", "cat", "exam"}
VALID_MODES = {"online", "takeaway", "sit_in"}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(
    title="UniTrack — University Assignments, CATs & Exams",
    version="1.0.0",
    lifespan=lifespan,
)


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _parse_deadline(raw: str) -> datetime:
    cleaned = raw.strip()
    if not cleaned:
        raise HTTPException(status_code=422, detail="Deadline is required.")
    try:
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail="Invalid deadline format. Use YYYY-MM-DDTHH:MM.",
        ) from exc


def _serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "email": user.email,
        "role": user.role,
        "created_at": _iso(user.created_at),
    }


def _serialize_assessment(a: Assessment) -> dict:
    return {
        "id": a.id,
        "unit_id": a.unit_id,
        "type": a.type,
        "title": a.title,
        "mode": a.mode,
        "deadline": _iso(a.deadline),
        "venue_or_link": a.venue_or_link,
        "instructions": a.instructions,
        "uploaded_by_name": a.uploaded_by_name,
        "has_attachment": bool(a.attachment_name and a.attachment_size),
        "attachment_name": a.attachment_name,
        "attachment_content_type": a.attachment_content_type,
        "attachment_size": a.attachment_size,
        "attachment_url": f"/api/assessments/{a.id}/attachment" if a.attachment_name else None,
        "created_at": _iso(a.created_at),
        "updated_at": _iso(a.updated_at),
    }


def _serialize_unit(u: Unit) -> dict:
    assessments = sorted(u.assessments, key=lambda x: (x.deadline or datetime.max.replace(tzinfo=timezone.utc), x.id))
    return {
        "id": u.id,
        "semester_id": u.semester_id,
        "code": u.code,
        "title": u.title,
        "lecturer": u.lecturer,
        "created_at": _iso(u.created_at),
        "assessments": [_serialize_assessment(a) for a in assessments],
    }


def _serialize_semester(s: Semester) -> dict:
    units = sorted(s.units, key=lambda x: (x.code.upper(), x.id))
    return {
        "id": s.id,
        "academic_year_id": s.academic_year_id,
        "semester_number": s.semester_number,
        "label": s.label,
        "created_at": _iso(s.created_at),
        "units": [_serialize_unit(u) for u in units],
    }


def _serialize_year(y: AcademicYear) -> dict:
    semesters = sorted(y.semesters, key=lambda x: (x.semester_number, x.id))
    return {
        "id": y.id,
        "course_id": y.course_id,
        "year_number": y.year_number,
        "label": y.label,
        "created_at": _iso(y.created_at),
        "semesters": [_serialize_semester(s) for s in semesters],
    }


def _serialize_course(c: Course, include_tree: bool = False) -> dict:
    payload = {
        "id": c.id,
        "code": c.code,
        "name": c.name,
        "institution": c.institution,
        "description": c.description,
        "allow_student_uploads": c.allow_student_uploads,
        "owner_id": c.owner_id,
        "owner_name": c.owner.full_name if c.owner else "Class Rep",
        "created_at": _iso(c.created_at),
    }
    if include_tree:
        years = sorted(c.academic_years, key=lambda x: (x.year_number, x.id))
        payload["academic_years"] = [_serialize_year(y) for y in years]
    return payload


async def _read_upload(file: Optional[UploadFile]) -> tuple[Optional[str], Optional[str], Optional[int], Optional[bytes]]:
    if file is None or not file.filename:
        return None, None, None, None
    filename = Path(file.filename).name.strip()
    ext = Path(filename).suffix.lower()
    if ext and ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )
    data = await file.read()
    if len(data) == 0:
        return None, None, None, None
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Attachment exceeds maximum size of {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
        )
    content_type = file.content_type or "application/octet-stream"
    return filename, content_type, len(data), data


# ================= HEALTH =================


@app.get("/api/health")
def health():
    return {"status": "ok"}


# ================= AUTH & CLASS-REP ACCOUNTS =================


@app.get("/api/auth/me")
def auth_me(user: Optional[User] = Depends(get_optional_user)):
    return {"authenticated": bool(user), "user": _serialize_user(user) if user else None}


@app.post("/api/auth/login")
def auth_login(payload: LoginRequest, response: Response, db: Session = Depends(get_db)):
    ident = payload.identifier.strip().lower()
    user = db.scalar(
        select(User).where(or_(User.username == ident, User.email == ident))
    )
    if not user or not user.is_active or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid username/email or password.")

    token = create_session_token(user.id)
    is_secure = os.environ.get("COOKIE_SECURE", "false").lower() in ("1", "true")
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=SESSION_MAX_AGE_SECONDS,
        httponly=True,
        samesite="lax",
        secure=is_secure,
        path="/",
    )
    return {"token": token, "user": _serialize_user(user)}


@app.post("/api/auth/logout")
def auth_logout(response: Response):
    response.delete_cookie(SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@app.get("/api/auth/users")
def list_users(
    current_user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    users = db.scalars(select(User).order_by(User.created_at.desc())).all()
    return [_serialize_user(u) for u in users]


@app.post("/api/auth/users", status_code=201)
def create_class_rep_account(
    payload: UserCreate,
    current_user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    role = payload.role if current_user.role == "admin" else "class_rep"
    user = User(
        username=payload.username,
        full_name=payload.full_name.strip(),
        email=payload.email,
        password_hash=hash_password(payload.password),
        role=role,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Username or email already exists.") from exc
    db.refresh(user)
    return _serialize_user(user)


@app.delete("/api/auth/users/{user_id}")
def delete_class_rep_account(
    user_id: int,
    current_user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    if current_user.id == user_id:
        raise HTTPException(status_code=400, detail="You cannot delete your own active account.")
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Account not found.")
    db.delete(target)
    db.commit()
    return {"deleted": True}


# ================= PUBLIC OVERVIEW & COURSES CRUD =================


@app.get("/api/overview")
def get_overview(
    course_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
):
    courses = db.scalars(
        select(Course).options(selectinload(Course.owner)).order_by(Course.created_at.asc())
    ).all()

    if not courses:
        return {"courses": [], "active_course": None}

    selected_id = course_id if course_id and any(c.id == course_id for c in courses) else courses[0].id

    active_course = db.scalar(
        select(Course)
        .where(Course.id == selected_id)
        .options(
            selectinload(Course.owner),
            selectinload(Course.academic_years)
            .selectinload(AcademicYear.semesters)
            .selectinload(Semester.units)
            .selectinload(Unit.assessments),
        )
    )
    return {
        "courses": [_serialize_course(c, include_tree=False) for c in courses],
        "active_course": _serialize_course(active_course, include_tree=True) if active_course else None,
    }


@app.get("/api/courses")
def list_courses(db: Session = Depends(get_db)):
    courses = db.scalars(
        select(Course).options(selectinload(Course.owner)).order_by(Course.created_at.asc())
    ).all()
    return [_serialize_course(c) for c in courses]


@app.post("/api/courses", status_code=201)
def create_course(
    payload: CourseCreate,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    course = Course(
        code=payload.code,
        name=payload.name.strip(),
        institution=payload.institution.strip(),
        description=payload.description.strip(),
        allow_student_uploads=payload.allow_student_uploads,
        owner_id=user.id,
    )
    db.add(course)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="A course with that code already exists.") from exc
    db.refresh(course)
    return _serialize_course(course)


@app.patch("/api/courses/{course_id}")
def update_course(
    course_id: int,
    payload: CourseUpdate,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")
    if payload.code is not None:
        course.code = payload.code
    if payload.name is not None:
        course.name = payload.name.strip()
    if payload.institution is not None:
        course.institution = payload.institution.strip()
    if payload.description is not None:
        course.description = payload.description.strip()
    if payload.allow_student_uploads is not None:
        course.allow_student_uploads = payload.allow_student_uploads
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Course code already in use.") from exc
    db.refresh(course)
    return _serialize_course(course)


@app.delete("/api/courses/{course_id}")
def delete_course(
    course_id: int,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")
    db.delete(course)
    db.commit()
    return {"deleted": True}


# ================= ACADEMIC YEARS CRUD =================


@app.post("/api/years", status_code=201)
def create_year(
    payload: AcademicYearCreate,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    course = db.get(Course, payload.course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")
    label = (payload.label or f"Year {payload.year_number}").strip()
    year = AcademicYear(course_id=course.id, year_number=payload.year_number, label=label)
    db.add(year)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"Year {payload.year_number} already exists in this course.") from exc
    db.refresh(year)
    return {
        "id": year.id,
        "course_id": year.course_id,
        "year_number": year.year_number,
        "label": year.label,
        "semesters": [],
    }


@app.patch("/api/years/{year_id}")
def update_year(
    year_id: int,
    payload: AcademicYearUpdate,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    year = db.get(AcademicYear, year_id)
    if not year:
        raise HTTPException(status_code=404, detail="Academic year not found.")
    if payload.year_number is not None:
        year.year_number = payload.year_number
    if payload.label is not None:
        year.label = payload.label.strip()
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="That academic year number already exists.") from exc
    db.refresh(year)
    return {"id": year.id, "course_id": year.course_id, "year_number": year.year_number, "label": year.label}


@app.delete("/api/years/{year_id}")
def delete_year(
    year_id: int,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    year = db.get(AcademicYear, year_id)
    if not year:
        raise HTTPException(status_code=404, detail="Academic year not found.")
    db.delete(year)
    db.commit()
    return {"deleted": True}


# ================= SEMESTERS CRUD =================


@app.post("/api/semesters", status_code=201)
def create_semester(
    payload: SemesterCreate,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    year = db.get(AcademicYear, payload.academic_year_id)
    if not year:
        raise HTTPException(status_code=404, detail="Academic year not found.")
    label = (payload.label or f"Semester {payload.semester_number}").strip()
    sem = Semester(academic_year_id=year.id, semester_number=payload.semester_number, label=label)
    db.add(sem)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail=f"Semester {payload.semester_number} already exists for {year.label}.",
        ) from exc
    db.refresh(sem)
    return {
        "id": sem.id,
        "academic_year_id": sem.academic_year_id,
        "semester_number": sem.semester_number,
        "label": sem.label,
        "units": [],
    }


@app.patch("/api/semesters/{semester_id}")
def update_semester(
    semester_id: int,
    payload: SemesterUpdate,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    sem = db.get(Semester, semester_id)
    if not sem:
        raise HTTPException(status_code=404, detail="Semester not found.")
    if payload.semester_number is not None:
        sem.semester_number = payload.semester_number
    if payload.label is not None:
        sem.label = payload.label.strip()
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="That semester number already exists in this year.") from exc
    db.refresh(sem)
    return {
        "id": sem.id,
        "academic_year_id": sem.academic_year_id,
        "semester_number": sem.semester_number,
        "label": sem.label,
    }


@app.delete("/api/semesters/{semester_id}")
def delete_semester(
    semester_id: int,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    sem = db.get(Semester, semester_id)
    if not sem:
        raise HTTPException(status_code=404, detail="Semester not found.")
    db.delete(sem)
    db.commit()
    return {"deleted": True}


# ================= UNITS CRUD =================


@app.post("/api/units", status_code=201)
def create_unit(
    payload: UnitCreate,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    sem = db.get(Semester, payload.semester_id)
    if not sem:
        raise HTTPException(status_code=404, detail="Semester not found.")
    unit = Unit(
        semester_id=sem.id,
        code=payload.code,
        title=payload.title.strip(),
        lecturer=payload.lecturer.strip(),
    )
    db.add(unit)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"Unit {payload.code} already exists in this semester.") from exc
    db.refresh(unit)
    return {
        "id": unit.id,
        "semester_id": unit.semester_id,
        "code": unit.code,
        "title": unit.title,
        "lecturer": unit.lecturer,
        "assessments": [],
    }


@app.patch("/api/units/{unit_id}")
def update_unit(
    unit_id: int,
    payload: UnitUpdate,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    unit = db.get(Unit, unit_id)
    if not unit:
        raise HTTPException(status_code=404, detail="Unit not found.")
    if payload.code is not None:
        unit.code = payload.code
    if payload.title is not None:
        unit.title = payload.title.strip()
    if payload.lecturer is not None:
        unit.lecturer = payload.lecturer.strip()
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="That unit code already exists in this semester.") from exc
    db.refresh(unit)
    return {
        "id": unit.id,
        "semester_id": unit.semester_id,
        "code": unit.code,
        "title": unit.title,
        "lecturer": unit.lecturer,
    }


@app.delete("/api/units/{unit_id}")
def delete_unit(
    unit_id: int,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    unit = db.get(Unit, unit_id)
    if not unit:
        raise HTTPException(status_code=404, detail="Unit not found.")
    db.delete(unit)
    db.commit()
    return {"deleted": True}


# ================= ASSESSMENTS (ASSIGNMENTS, CATs, EXAMS) CRUD + FILE UPLOAD =================


@app.post("/api/assessments", status_code=201)
async def create_assessment(
    unit_id: int = Form(...),
    type: str = Form(...),
    title: str = Form(...),
    mode: str = Form(...),
    deadline: str = Form(...),
    venue_or_link: str = Form(default=""),
    instructions: str = Form(default=""),
    uploaded_by_name: str = Form(default=""),
    attachment: Optional[UploadFile] = File(default=None),
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    unit = db.scalar(
        select(Unit)
        .where(Unit.id == unit_id)
        .options(selectinload(Unit.semester).selectinload(Semester.academic_year).selectinload(AcademicYear.course))
    )
    if not unit:
        raise HTTPException(status_code=404, detail="Unit not found.")

    course = unit.semester.academic_year.course
    if not user and not course.allow_student_uploads:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in as a class rep to upload assessments.",
        )

    clean_type = type.strip().lower()
    clean_mode = mode.strip().lower()
    if clean_type not in VALID_TYPES:
        raise HTTPException(status_code=422, detail="Type must be assignment, cat, or exam.")
    if clean_mode not in VALID_MODES:
        raise HTTPException(status_code=422, detail="Mode must be online, takeaway, or sit_in.")
    clean_title = title.strip()
    if len(clean_title) < 2:
        raise HTTPException(status_code=422, detail="Title must be at least 2 characters.")

    parsed_deadline = _parse_deadline(deadline)
    att_name, att_ctype, att_size, att_data = await _read_upload(attachment)

    uploader = user.full_name if user else (uploaded_by_name.strip() or "Student Contributor")

    assessment = Assessment(
        unit_id=unit.id,
        type=clean_type,
        title=clean_title,
        mode=clean_mode,
        deadline=parsed_deadline,
        venue_or_link=venue_or_link.strip(),
        instructions=instructions.strip(),
        uploaded_by_name=uploader,
        attachment_name=att_name,
        attachment_content_type=att_ctype,
        attachment_size=att_size,
        attachment_data=att_data,
    )
    db.add(assessment)
    db.commit()
    db.refresh(assessment)
    return _serialize_assessment(assessment)


@app.patch("/api/assessments/{assessment_id}")
async def update_assessment(
    assessment_id: int,
    unit_id: Optional[int] = Form(default=None),
    type: Optional[str] = Form(default=None),
    title: Optional[str] = Form(default=None),
    mode: Optional[str] = Form(default=None),
    deadline: Optional[str] = Form(default=None),
    venue_or_link: Optional[str] = Form(default=None),
    instructions: Optional[str] = Form(default=None),
    remove_attachment: bool = Form(default=False),
    attachment: Optional[UploadFile] = File(default=None),
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    assessment = db.get(Assessment, assessment_id)
    if not assessment:
        raise HTTPException(status_code=404, detail="Assessment not found.")

    if unit_id is not None:
        if not db.get(Unit, unit_id):
            raise HTTPException(status_code=404, detail="Target unit not found.")
        assessment.unit_id = unit_id
    if type is not None:
        clean_type = type.strip().lower()
        if clean_type not in VALID_TYPES:
            raise HTTPException(status_code=422, detail="Type must be assignment, cat, or exam.")
        assessment.type = clean_type
    if mode is not None:
        clean_mode = mode.strip().lower()
        if clean_mode not in VALID_MODES:
            raise HTTPException(status_code=422, detail="Mode must be online, takeaway, or sit_in.")
        assessment.mode = clean_mode
    if title is not None:
        clean_title = title.strip()
        if len(clean_title) < 2:
            raise HTTPException(status_code=422, detail="Title must be at least 2 characters.")
        assessment.title = clean_title
    if deadline is not None:
        assessment.deadline = _parse_deadline(deadline)
    if venue_or_link is not None:
        assessment.venue_or_link = venue_or_link.strip()
    if instructions is not None:
        assessment.instructions = instructions.strip()

    if remove_attachment:
        assessment.attachment_name = None
        assessment.attachment_content_type = None
        assessment.attachment_size = None
        assessment.attachment_data = None

    att_name, att_ctype, att_size, att_data = await _read_upload(attachment)
    if att_name and att_data is not None:
        assessment.attachment_name = att_name
        assessment.attachment_content_type = att_ctype
        assessment.attachment_size = att_size
        assessment.attachment_data = att_data

    db.commit()
    db.refresh(assessment)
    return _serialize_assessment(assessment)


@app.delete("/api/assessments/{assessment_id}")
def delete_assessment(
    assessment_id: int,
    user: User = Depends(require_class_rep),
    db: Session = Depends(get_db),
):
    assessment = db.get(Assessment, assessment_id)
    if not assessment:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    db.delete(assessment)
    db.commit()
    return {"deleted": True}


@app.get("/api/assessments/{assessment_id}/attachment")
def download_attachment(
    assessment_id: int,
    inline: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    assessment = db.get(Assessment, assessment_id)
    if not assessment or not assessment.attachment_data or not assessment.attachment_name:
        raise HTTPException(status_code=404, detail="Attachment not found.")

    disposition = "inline" if inline else "attachment"
    safe_name = assessment.attachment_name.replace('"', "")
    headers = {
        "Content-Disposition": f'{disposition}; filename="{safe_name}"',
        "Content-Length": str(len(assessment.attachment_data)),
    }
    return StreamingResponse(
        iter([assessment.attachment_data]),
        media_type=assessment.attachment_content_type or "application/octet-stream",
        headers=headers,
    )


# ================= FRONTEND STATIC & SPA FALLBACK =================


if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API route not found.")
    index_file = STATIC_DIR / "index.html"
    if not index_file.exists():
        raise HTTPException(status_code=404, detail="Frontend assets missing.")
    return FileResponse(index_file)
