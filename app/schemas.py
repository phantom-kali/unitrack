from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

AssessmentType = Literal["assignment", "cat", "exam"]
AssessmentMode = Literal["online", "takeaway", "sit_in"]
UserRole = Literal["admin", "class_rep"]


class LoginRequest(BaseModel):
    identifier: str = Field(..., min_length=2, max_length=160)
    password: str = Field(..., min_length=4, max_length=128)


class UserCreate(BaseModel):
    username: str = Field(..., min_length=3, max_length=64)
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=6, max_length=128)
    role: UserRole = "class_rep"

    @field_validator("username")
    @classmethod
    def clean_username(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not cleaned or any(ch.isspace() for ch in cleaned):
            raise ValueError("Username cannot contain spaces.")
        return cleaned

    @field_validator("email")
    @classmethod
    def clean_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
            raise ValueError("Enter a valid email address.")
        return cleaned


class UserOut(BaseModel):
    id: int
    username: str
    full_name: str
    email: str
    role: str
    created_at: datetime


class CourseCreate(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    name: str = Field(..., min_length=2, max_length=160)
    institution: str = Field(default="", max_length=160)
    description: str = Field(default="", max_length=1000)
    allow_student_uploads: bool = False

    @field_validator("code")
    @classmethod
    def upper_code(cls, v: str) -> str:
        return v.strip().upper()


class CourseUpdate(BaseModel):
    code: Optional[str] = Field(default=None, min_length=2, max_length=32)
    name: Optional[str] = Field(default=None, min_length=2, max_length=160)
    institution: Optional[str] = Field(default=None, max_length=160)
    description: Optional[str] = Field(default=None, max_length=1000)
    allow_student_uploads: Optional[bool] = None

    @field_validator("code")
    @classmethod
    def upper_code(cls, v: Optional[str]) -> Optional[str]:
        return v.strip().upper() if v is not None else None


class AcademicYearCreate(BaseModel):
    course_id: int
    year_number: int = Field(..., ge=1, le=8)
    label: Optional[str] = Field(default=None, max_length=64)


class AcademicYearUpdate(BaseModel):
    year_number: Optional[int] = Field(default=None, ge=1, le=8)
    label: Optional[str] = Field(default=None, min_length=1, max_length=64)


class SemesterCreate(BaseModel):
    academic_year_id: int
    semester_number: int = Field(..., ge=1, le=4)
    label: Optional[str] = Field(default=None, max_length=64)


class SemesterUpdate(BaseModel):
    semester_number: Optional[int] = Field(default=None, ge=1, le=4)
    label: Optional[str] = Field(default=None, min_length=1, max_length=64)


class UnitCreate(BaseModel):
    semester_id: int
    code: str = Field(..., min_length=2, max_length=32)
    title: str = Field(..., min_length=2, max_length=180)
    lecturer: str = Field(..., min_length=2, max_length=140)

    @field_validator("code")
    @classmethod
    def upper_code(cls, v: str) -> str:
        return v.strip().upper()


class UnitUpdate(BaseModel):
    code: Optional[str] = Field(default=None, min_length=2, max_length=32)
    title: Optional[str] = Field(default=None, min_length=2, max_length=180)
    lecturer: Optional[str] = Field(default=None, min_length=2, max_length=140)

    @field_validator("code")
    @classmethod
    def upper_code(cls, v: Optional[str]) -> Optional[str]:
        return v.strip().upper() if v is not None else None
