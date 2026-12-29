import math

import pytest
from pydantic import ValidationError

from backend.behavior.intents import procedural, reaction
from backend.behavior.motion import Catalog, Motion, motion3, retime, validate


def clip(target="Tilt", middle=7, end=0, t=400, duration=1100, mode="additive"):
    return Motion.model_validate(
        {
            "name": "test",
            "duration_ms": duration,
            "curves": [
                {
                    "parameter": target,
                    "mode": mode,
                    "keyframes": [
                        {"t_ms": 0, "value": end},
                        {"t_ms": t, "value": middle},
                        {"t_ms": duration, "value": end},
                    ],
                }
            ],
        }
    )


@pytest.mark.parametrize(
    "args",
    [{"target": "locked"}, {"middle": math.nan}, {"middle": 20.01}, {"t": 1100}, {"duration": 8001}],
)
def test_invalid(catalog, args):
    with pytest.raises(ValueError):
        validate(clip(**args), catalog)


def test_ambiguous_or_long_curves(catalog):
    m = clip()
    m.curves *= 2
    with pytest.raises(ValueError, match="重复"):
        validate(m, catalog)
    m = clip().model_dump()
    m["curves"][0]["keyframes"] *= 9
    with pytest.raises(ValidationError):
        Motion.model_validate(m)
    data = catalog.model_dump()
    data["parameters"].append(data["parameters"][0])
    with pytest.raises(ValidationError):
        Catalog.model_validate(data)


def test_absolute_additive_and_motion3(catalog):
    add = clip(target="Turn", middle=7)
    absolute = clip(target="Turn", middle=12, end=5, mode="absolute")
    assert motion3(add, catalog) == motion3(absolute, catalog)
    exported = motion3(add, catalog)
    assert exported["Version"] == 3
    assert exported["Meta"]["CurveCount"] == 1
    assert exported["Meta"]["TotalPointCount"] == 7
    assert exported["Meta"]["TotalSegmentCount"] == 2
    assert exported["Meta"]["Duration"] == 1.1
    curve = exported["Curves"][0]
    assert curve["Target"] == "Parameter" and curve["Id"] == "Turn"
    # Two cubic Beziers, both with horizontal endpoint tangents.
    assert curve["Segments"] == pytest.approx(
        [0, 5, 1, 0.4 / 3, 5, 0.8 / 3, 12, 0.4, 12, 1, 0.4 + 0.7 / 3, 12, 1.1 - 0.7 / 3, 5, 1.1, 5]
    )


@pytest.mark.parametrize(
    "prompt,gesture",
    [("轻轻点头", "nod"), ("眨眨眼", "blink")],
)
def test_procedural_uses_actual_parameters(catalog, prompt, gesture):
    m = procedural(prompt, catalog)
    assert reaction(prompt).behavior[0].gesture == gesture
    assert 0 < len(m.curves) <= len(catalog.supported())
    assert all(c.parameter in catalog.supported() for c in m.curves)
    validate(m, catalog)


def test_adjustment_preserves_original_and_clamps(catalog):
    original = clip(target="Turn", middle=25)
    adjusted = retime(original, catalog, 1.4, 0.5)
    assert original.duration_ms == 1100 and adjusted.duration_ms == 2200
    assert [k.t_ms for k in adjusted.curves[0].keyframes] == [0, 800, 2200]
    assert [k.value for k in adjusted.curves[0].keyframes] == [0, 25, 0]
    smaller = retime(original, catalog, 0.5, 1.25)
    assert smaller.duration_ms == 880 and smaller.curves[0].keyframes[1].value == 12.5
    with pytest.raises(ValueError):
        retime(clip(t=140, middle=19), catalog, 1, 1.6)


def test_nod_uses_mapped_neutral_and_writable_travel(catalog):
    head, body = catalog.parameters[:2]
    body.semantic = "body.pitch"
    assert catalog.nod_axis() is head
    head.writable = False
    assert catalog.nod_axis() is body
    assert clip("Turn", 2, end=5, mode="absolute").dips_below_neutral(body)
    assert not clip("Turn", 2).dips_below_neutral(body)
    body.min = body.default
    with pytest.raises(ValueError, match="俯仰"):
        catalog.nod_axis()
