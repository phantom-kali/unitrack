import os
import tempfile

# Use an isolated temp SQLite database for tests before importing app
_tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
_tmp.close()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp.name}"
os.environ["SECRET_KEY"] = "test-secret-key-for-unitrack"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.seed import TEST_REP_PASSWORD, TEST_REP_USERNAME, seed_demo_data  # noqa: E402


def test_full_public_read_and_class_rep_crud():
    seed_res = seed_demo_data()
    assert seed_res["seeded"] is True
    assert seed_res["units_count"] >= 8

    with TestClient(app) as client:
        # 1. Public viewers can read full overview without an account
        res = client.get("/api/overview")
        assert res.status_code == 200
        body = res.json()
        assert len(body["courses"]) == 1
        course = body["active_course"]
        assert course["code"] == "BSCS"
        assert len(course["academic_years"]) == 4

        # Verify Year 2 Semester 1 has 8 units with code, title, lecturer
        y2 = next(y for y in course["academic_years"] if y["year_number"] == 2)
        s1 = next(s for s in y2["semesters"] if s["semester_number"] == 1)
        assert len(s1["units"]) == 8
        for u in s1["units"]:
            assert u["code"] and u["title"] and u["lecturer"]

        # 2. Public user can download an attachment without logging in
        first_with_att = next(
            a for u in s1["units"] for a in u["assessments"] if a["has_attachment"]
        )
        dl = client.get(first_with_att["attachment_url"])
        assert dl.status_code == 200
        assert len(dl.content) > 10

        # 3. Unauthenticated mutations are blocked
        assert client.post("/api/years", json={"course_id": course["id"], "year_number": 5}).status_code == 401
        assert client.post(
            "/api/assessments",
            data={
                "unit_id": s1["units"][0]["id"],
                "type": "cat",
                "title": "Unauthorized CAT",
                "mode": "online",
                "deadline": "2027-01-15T10:00:00Z",
            },
        ).status_code == 401

        # 4. Sign in as test Class Rep
        login = client.post(
            "/api/auth/login",
            json={"identifier": TEST_REP_USERNAME, "password": TEST_REP_PASSWORD},
        )
        assert login.status_code == 200
        assert login.json()["user"]["username"] == TEST_REP_USERNAME

        # 5. Create additional class-rep account
        new_rep = client.post(
            "/api/auth/users",
            json={
                "username": "bbit_rep",
                "full_name": "Daniel Kariuki",
                "email": "bbit@unitrack.demo",
                "password": "StrongPassword1!",
            },
        )
        assert new_rep.status_code == 201
        rep_id = new_rep.json()["id"]

        # 6. Full CRUD: Course -> Academic Year -> Semester -> Unit -> Assessment (with attachment)
        c_res = client.post(
            "/api/courses",
            json={"code": "BBIT", "name": "BSc. Business IT", "institution": "Faculty of Computing"},
        )
        assert c_res.status_code == 201
        c_id = c_res.json()["id"]

        assert client.patch(f"/api/courses/{c_id}", json={"name": "BSc. Business Information Technology"}).status_code == 200

        y_res = client.post("/api/years", json={"course_id": c_id, "year_number": 1, "label": "Year 1"})
        assert y_res.status_code == 201
        y_id = y_res.json()["id"]
        assert client.patch(f"/api/years/{y_id}", json={"label": "First Year"}).status_code == 200

        sem_res = client.post("/api/semesters", json={"academic_year_id": y_id, "semester_number": 1})
        assert sem_res.status_code == 201
        sem_id = sem_res.json()["id"]
        assert client.patch(f"/api/semesters/{sem_id}", json={"label": "Sem 1"}).status_code == 200

        u_res = client.post(
            "/api/units",
            json={
                "semester_id": sem_id,
                "code": "BIT 101",
                "title": "Introduction to Business Systems",
                "lecturer": "Dr. Peter Ndegwa",
            },
        )
        assert u_res.status_code == 201
        u_id = u_res.json()["id"]
        assert client.patch(f"/api/units/{u_id}", json={"lecturer": "Prof. Peter Ndegwa"}).status_code == 200

        a_res = client.post(
            "/api/assessments",
            data={
                "unit_id": str(u_id),
                "type": "cat",
                "title": "CAT 1: Systems Modeling",
                "mode": "sit_in",
                "deadline": "2027-02-10T09:30:00Z",
                "venue_or_link": "Hall 4",
                "instructions": "Bring student ID.",
            },
            files={"attachment": ("cat1_guide.txt", b"Sample CAT 1 revision guide", "text/plain")},
        )
        assert a_res.status_code == 201
        a_id = a_res.json()["id"]
        assert a_res.json()["has_attachment"] is True

        # Update assessment mode & remove attachment
        up = client.patch(
            f"/api/assessments/{a_id}",
            data={"mode": "takeaway", "remove_attachment": "true"},
        )
        assert up.status_code == 200
        assert up.json()["mode"] == "takeaway"
        assert up.json()["has_attachment"] is False

        # Delete cascading cleanly
        assert client.delete(f"/api/assessments/{a_id}").status_code == 200
        assert client.delete(f"/api/units/{u_id}").status_code == 200
        assert client.delete(f"/api/semesters/{sem_id}").status_code == 200
        assert client.delete(f"/api/years/{y_id}").status_code == 200
        assert client.delete(f"/api/courses/{c_id}").status_code == 200
        assert client.delete(f"/api/auth/users/{rep_id}").status_code == 200

        # SPA HTML loads
        spa = client.get("/")
        assert spa.status_code == 200
        assert "UniTrack" in spa.text
