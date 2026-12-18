"""Idempotent seeder for the test Class-Rep account and a realistic University test course."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from .auth import hash_password
from .database import Base, SessionLocal, engine
from .models import AcademicYear, Assessment, Course, Semester, Unit, User

TEST_REP_USERNAME = "classrep"
TEST_REP_EMAIL = "classrep@unitrack.demo"
TEST_REP_PASSWORD = "ClassRep2026!"
TEST_REP_NAME = "Mercy Wanjiku (Class Rep)"


def _sample_brief(unit_code: str, title: str, mode: str, notes: str) -> bytes:
    body = (
        f"UNITRACK ASSESSMENT BRIEF\n"
        f"=========================\n"
        f"Unit: {unit_code}\n"
        f"Assessment: {title}\n"
        f"Mode: {mode.upper()}\n\n"
        f"Instructions:\n{notes}\n"
    )
    return body.encode("utf-8")


def seed_demo_data() -> dict:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        user = db.scalar(select(User).where(User.username == TEST_REP_USERNAME))
        if not user:
            user = User(
                username=TEST_REP_USERNAME,
                full_name=TEST_REP_NAME,
                email=TEST_REP_EMAIL,
                password_hash=hash_password(TEST_REP_PASSWORD),
                role="admin",
            )
            db.add(user)
            db.commit()
            db.refresh(user)

        course = db.scalar(select(Course).where(Course.code == "BSCS"))
        if course:
            return {
                "seeded": False,
                "message": "Test course BSCS already exists.",
                "username": TEST_REP_USERNAME,
                "email": TEST_REP_EMAIL,
                "course_code": course.code,
            }

        course = Course(
            code="BSCS",
            name="BSc. Computer Science",
            institution="School of Computing & Informatics",
            description="4-year undergraduate program tracking coursework assignments, CATs, and end-of-semester examinations.",
            allow_student_uploads=False,
            owner_id=user.id,
        )
        db.add(course)
        db.flush()

        # Create Years 1 to 4, each with Semesters 1 and 2 (plus Semester 3 for Year 3 industrial attachment term)
        year_objects = {}
        sem_objects = {}
        for yr in range(1, 5):
            y = AcademicYear(course_id=course.id, year_number=yr, label=f"Year {yr}")
            db.add(y)
            db.flush()
            year_objects[yr] = y

            sem_count = 3 if yr == 3 else 2
            for sm in range(1, sem_count + 1):
                s = Semester(academic_year_id=y.id, semester_number=sm, label=f"Semester {sm}")
                db.add(s)
                db.flush()
                sem_objects[(yr, sm)] = s

        # Populate Year 2, Semester 1 with a realistic full load of 8 units
        y2s1 = sem_objects[(2, 1)]
        y2s1_units = [
            ("CSC 211", "Data Structures & Algorithms", "Dr. Amina Ochieng"),
            ("CSC 212", "Object-Oriented Programming II", "Mr. Brian Kamau"),
            ("CSC 213", "Database Management Systems", "Dr. Faith Mwangi"),
            ("CSC 214", "Computer Organization & Architecture", "Prof. David Njoroge"),
            ("CSC 215", "Operating Systems Principles", "Ms. Grace Mutua"),
            ("CSC 216", "Web Application Engineering", "Mr. Kevin Otieno"),
            ("MAT 211", "Discrete Mathematics II", "Dr. Samuel Kipchoge"),
            ("STA 212", "Probability & Statistics for Computing", "Mrs. Lydia Nyambura"),
        ]
        unit_map = {}
        for code, title, lec in y2s1_units:
            u = Unit(semester_id=y2s1.id, code=code, title=title, lecturer=lec)
            db.add(u)
            db.flush()
            unit_map[code] = u

        # Populate a few units in Year 1 Semester 1 and Year 2 Semester 2 so switching tabs feels alive
        y1s1 = sem_objects[(1, 1)]
        for code, title, lec in [
            ("CSC 111", "Introduction to Programming", "Mr. Brian Kamau"),
            ("CSC 112", "Digital Logic Design", "Prof. David Njoroge"),
            ("MAT 111", "Calculus I", "Dr. Samuel Kipchoge"),
        ]:
            u = Unit(semester_id=y1s1.id, code=code, title=title, lecturer=lec)
            db.add(u)
            db.flush()
            unit_map[code] = u

        y2s2 = sem_objects[(2, 2)]
        for code, title, lec in [
            ("CSC 221", "Computer Networks", "Dr. Amina Ochieng"),
            ("CSC 222", "Software Engineering", "Mr. Kevin Otieno"),
        ]:
            u = Unit(semester_id=y2s2.id, code=code, title=title, lecturer=lec)
            db.add(u)
            db.flush()
            unit_map[code] = u

        now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)

        assessments_spec = [
            # CSC 211 — Assignment + 2 CATs + Exam
            (
                "CSC 211",
                "assignment",
                "Assignment 1: AVL Trees & Priority Queues",
                "takeaway",
                now + timedelta(days=2, hours=14),
                "Submit PDF + source zip on LMS",
                "Implement insertion, deletion, and heap-sort benchmarks in Python or C++. Include complexity plots.",
                True,
            ),
            (
                "CSC 211",
                "cat",
                "CAT 1: Asymptotic Analysis & Linked Structures",
                "sit_in",
                now + timedelta(days=5, hours=9),
                "Science Complex — LT 2",
                "Closed-book 1-hour sit-in CAT covering Big-O proofs, recursion trees, stacks, and queues.",
                True,
            ),
            (
                "CSC 211",
                "cat",
                "CAT 2: Graph Traversal & Shortest Paths",
                "online",
                now + timedelta(days=19, hours=11),
                "https://lms.unitrack.demo/csc211-cat2",
                "Timed 45-minute online assessment on BFS, DFS, Dijkstra, and Minimum Spanning Trees.",
                False,
            ),
            (
                "CSC 211",
                "exam",
                "End-of-Semester Examination — CSC 211",
                "sit_in",
                now + timedelta(days=42, hours=8),
                "Main Examination Hall B",
                "2-hour comprehensive written exam. Answer Section A (compulsory) and any two questions from Section B.",
                False,
            ),
            # CSC 212
            (
                "CSC 212",
                "assignment",
                "Assignment 1: SOLID Design Patterns Refactor",
                "online",
                now + timedelta(days=3, hours=21),
                "Push to GitHub Classroom link",
                "Refactor the provided billing module using Strategy and Factory patterns with unit tests.",
                True,
            ),
            (
                "CSC 212",
                "cat",
                "CAT 1: Generics, Interfaces & Exception Handling",
                "sit_in",
                now + timedelta(days=7, hours=10),
                "Engineering Block — Room 104",
                "Bring student ID and blue/black pen. No programmable calculators needed.",
                False,
            ),
            (
                "CSC 212",
                "cat",
                "CAT 2: Concurrency & Streams Mini-Project",
                "takeaway",
                now + timedelta(days=22, hours=17),
                "Upload report PDF to portal",
                "Build a multi-threaded log aggregator and submit a 4-page design report.",
                True,
            ),
            # CSC 213
            (
                "CSC 213",
                "assignment",
                "Assignment 1: ER Diagram & 3NF Normalization",
                "takeaway",
                now + timedelta(days=1, hours=16),
                "Hand in printed copy to Class Rep / upload PDF",
                "Normalize the hospital records schema up to BCNF and attach PostgreSQL DDL scripts.",
                True,
            ),
            (
                "CSC 213",
                "cat",
                "CAT 1: Relational Algebra & SQL Joins",
                "online",
                now + timedelta(days=6, hours=14),
                "https://lms.unitrack.demo/csc213-cat1",
                "Live SQL query writing test. Ensure stable internet 10 minutes before start.",
                False,
            ),
            (
                "CSC 213",
                "cat",
                "CAT 2: Indexing, Transactions & ACID",
                "sit_in",
                now + timedelta(days=24, hours=9),
                "Computer Lab 3",
                "Sit-in assessment covering B+ trees, serializability, and deadlock recovery.",
                False,
            ),
            (
                "CSC 213",
                "exam",
                "End-of-Semester Examination — CSC 213",
                "sit_in",
                now + timedelta(days=44, hours=13),
                "Main Examination Hall A",
                "2-hour written paper covering relational design, query optimization, and concurrency control.",
                False,
            ),
            # CSC 214
            (
                "CSC 214",
                "cat",
                "CAT 1: MIPS Assembly & Pipelining",
                "sit_in",
                now + timedelta(days=9, hours=8),
                "Science Complex — LT 1",
                "Covers datapath hazards, cache mapping, and two's complement arithmetic.",
                False,
            ),
            # CSC 215
            (
                "CSC 215",
                "assignment",
                "Assignment 1: CPU Scheduling Simulator",
                "takeaway",
                now + timedelta(days=4, hours=20),
                "Submit ZIP archive via portal",
                "Simulate FCFS, SJF, and Round-Robin scheduling and compare average turnaround times.",
                True,
            ),
            (
                "CSC 215",
                "cat",
                "CAT 1: Processes, Threads & Semaphores",
                "online",
                now + timedelta(days=11, hours=15),
                "https://lms.unitrack.demo/csc215-cat1",
                "40-minute online quiz on synchronization primitives and classical IPC problems.",
                False,
            ),
            # CSC 216
            (
                "CSC 216",
                "assignment",
                "Assignment 1: Accessible Responsive Course Portal",
                "online",
                now + timedelta(days=8, hours=23),
                "Submit live URL + repo link",
                "Build a responsive mobile-first web app with REST API integration and semantic HTML.",
                True,
            ),
            (
                "CSC 216",
                "cat",
                "CAT 1: HTTP, REST & Authentication Flows",
                "online",
                now + timedelta(days=14, hours=12),
                "https://lms.unitrack.demo/csc216-cat1",
                "Online scenario-based CAT covering cookies, CORS, CSRF, and REST status codes.",
                False,
            ),
            # MAT 211
            (
                "MAT 211",
                "cat",
                "CAT 1: Recurrence Relations & Generating Functions",
                "sit_in",
                now + timedelta(days=10, hours=11),
                "Mathematics Block — Room 202",
                "Closed-book 1-hour sit-in CAT. Show all intermediate derivation steps.",
                False,
            ),
            # STA 212
            (
                "STA 212",
                "assignment",
                "Assignment 1: Hypothesis Testing Case Study",
                "takeaway",
                now + timedelta(days=12, hours=17),
                "Upload PDF report",
                "Analyze the provided latency dataset using t-tests and chi-square goodness-of-fit.",
                True,
            ),
            # Past/completed item in Year 1 Sem 1 for realism
            (
                "CSC 111",
                "exam",
                "End-of-Semester Examination — CSC 111",
                "sit_in",
                now - timedelta(days=90),
                "Main Examination Hall A",
                "Completed Year 1 Semester 1 final exam archive.",
                False,
            ),
        ]

        for unit_code, a_type, title, mode, deadline, venue, notes, attach in assessments_spec:
            u = unit_map[unit_code]
            att_bytes = _sample_brief(unit_code, title, mode, notes) if attach else None
            att_name = (
                f"{unit_code.replace(' ', '_')}_{a_type}_{title.split(':')[0].replace(' ', '_')}.txt"
                if attach
                else None
            )
            db.add(
                Assessment(
                    unit_id=u.id,
                    type=a_type,
                    title=title,
                    mode=mode,
                    deadline=deadline,
                    venue_or_link=venue,
                    instructions=notes,
                    uploaded_by_name=user.full_name,
                    attachment_name=att_name,
                    attachment_content_type="text/plain; charset=utf-8" if attach else None,
                    attachment_size=len(att_bytes) if att_bytes else None,
                    attachment_data=att_bytes,
                )
            )

        db.commit()
        return {
            "seeded": True,
            "username": TEST_REP_USERNAME,
            "email": TEST_REP_EMAIL,
            "password": TEST_REP_PASSWORD,
            "course_code": course.code,
            "units_count": len(unit_map),
            "assessments_count": len(assessments_spec),
        }
    finally:
        db.close()


if __name__ == "__main__":
    result = seed_demo_data()
    print(result)
