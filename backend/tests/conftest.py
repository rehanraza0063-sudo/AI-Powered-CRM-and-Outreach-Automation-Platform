"""Test fixtures and configuration for backend pytest suite."""

import os
import sys
from copy import deepcopy
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

CWD = Path.cwd().resolve()
REPO_ROOT = Path(__file__).resolve().parent.parent.parent
BACKEND_DIR = REPO_ROOT / "backend"

for path in (CWD, REPO_ROOT, BACKEND_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

os.environ["ENVIRONMENT"] = "testing"
os.environ["SECRET_KEY"] = "test-secret-key-for-unit-testing-min-32-chars-long!"
os.environ["GEMINI_MOCK_MODE"] = "true"

try:
    from backend.app.main import app
    from backend.app.core.security import create_access_token
except ModuleNotFoundError:
    from app.main import app
    from app.core.security import create_access_token


@pytest.fixture(scope="session")
def client():
    """Provides a shared TestClient instance for API tests."""
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def authenticated_user(client):
    """Authenticate test users using real JWT tokens."""
    previous_auth = client.headers.get("Authorization")

    def authenticate(user):
        token = create_access_token(
            {
                "sub": str(user["id"]),
                "role": user["role"],
                "email": user.get("email"),
                "full_name": user.get("full_name"),
            }
        )
        client.headers["Authorization"] = f"Bearer {token}"

    try:
        yield authenticate
    finally:
        if previous_auth is None:
            client.headers.pop("Authorization", None)
        else:
            client.headers["Authorization"] = previous_auth


@pytest.fixture
def isolated_api_state():
    """Restore mutable API state after each test."""
    from backend.app.api.v1 import error_center, suppression

    original_errors = deepcopy(error_center.SAMPLE_ERRORS)
    original_suppressions = deepcopy(suppression.SUPPRESSION_LIST)

    try:
        yield
    finally:
        error_center.SAMPLE_ERRORS[:] = original_errors
        suppression.SUPPRESSION_LIST[:] = original_suppressions
