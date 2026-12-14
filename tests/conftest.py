"""Small, synthetic, local-only inputs. Never point tests at the user's library."""

import io

import cv2
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.behavior.motion import Catalog
from backend.main import create_app


@pytest.fixture(scope="session", autouse=True)
def cpu_budget():
    cv2.setNumThreads(2)


@pytest.fixture
def app(tmp_path):
    return create_app(tmp_path, token="test-session")


@pytest.fixture
def client(app):
    with TestClient(app, base_url="http://127.0.0.1") as c:
        assert c.post("/session", headers={"x-session": "test-session"}).status_code == 204
        yield c


@pytest.fixture
def catalog():
    params = [
        ("Tilt", -20, 20, 0, "head.pitch"),
        ("Turn", -15, 30, 5, "head.yaw"),
        ("Roll", -12, 12, 0, "head.roll"),
        ("EyeL", 0, 1, 1, "eyes.left_open"),
        ("EyeR", 0, 1, 1, "eyes.right_open"),
        ("Look", -1, 1, 0, "gaze.x"),
        ("Smile", -1, 1, 0, "mouth.form"),
        ("Mouth", 0, 1, 0, "mouth.open"),
        ("OutfitToggle", 0, 1, 1, ""),
        ("locked", 0, 0, 0, ""),
    ]
    return Catalog(
        parameters=[
            {"id": name, "min": lo, "max": hi, "default": d, "current": d, "semantic": sem}
            for name, lo, hi, d, sem in params
        ]
    )


@pytest.fixture
def png():
    data = io.BytesIO()
    Image.new("RGBA", (17, 47), (205, 236, 251, 187)).save(data, "PNG")
    return data.getvalue()
