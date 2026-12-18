import math

import pytest
from pydantic import ValidationError

from backend.behavior.intents import procedural, reaction, requests_nod
from backend.behavior.motion import Catalog, Motion, motion3, retime, validate
from backend.llm.providers import HTTPProvider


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
    [
        {"target": "missing"},
        {"target": "OutfitToggle"},
        {"target": "locked"},
        {"middle": math.inf},
        {"middle": -math.inf},
        {"middle": math.nan},
        {"middle": True},
        {"middle": 20.01},
        {"middle": "3"},
        {"t": 20},
        {"t": 40, "middle": 18},
        {"t": 1100},
        {"t": 1200},
        {"t": 2.5},
        {"duration": 8001},
        {"duration": 250},
        {"end": 1},
        {"mode": "replace"},
        {"target": "EyeL", "middle": 0.2},
        {"target": "Turn", "mode": "absolute", "end": 0},
    ],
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
    [
        ("轻轻点头", "nod"),
        ("做一个害羞的表情", "shy"),
        ("向左边看", "look_left"),
        ("表现得有些不耐烦", "impatient"),
        ("単眼 wink", "wink"),
        ("摇一摇头 shake", "shake"),
        ("笑眼", "happy_eyes"),
        ("有些困了", "sleepy"),
        ("轻声叹气", "sigh"),
        ("笑一个", "smile"),
        ("有点惊讶", "surprise"),
        ("想一想", "think"),
        ("眨眨眼", "blink"),
    ],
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


def test_absent_dof(catalog):
    with pytest.raises(ValueError, match="自由度"):
        procedural("举起手臂", catalog)
    with pytest.raises(ValueError, match="映射"):
        procedural("歪头", Catalog(parameters=[]))


@pytest.mark.parametrize("prompt", ["轻轻点头", "点了点头", "特别轻地点两下头", "please nod", "うなずいて"])
def test_nod_template(prompt, catalog):
    assert requests_nod(prompt)
    assert procedural(prompt, catalog).dips_below_neutral(catalog.nod_axis())


@pytest.mark.parametrize(
    "prompt", ["别点头，只眨眼", "摇头而不是点头", "有点头晕", "nodules", "don't nod", "うなずかないで"]
)
def test_no_nod_constraint(prompt):
    assert not requests_nod(prompt)
    assert reaction(prompt).behavior[0].gesture != "nod"


@pytest.mark.parametrize("bad", [clip("Turn"), clip("Tilt", 0), clip("Tilt", 6)])
def test_workshop_retries_wrong_axis_or_direction(client, catalog, monkeypatch, bad):
    calls = []
    correct = clip("Tilt", -5)
    correct.curves.extend(clip("Smile", 0.5).curves)

    async def stream(self, messages, *, structured):
        assert structured
        calls.append(messages[-1]["content"])
        yield (bad if len(calls) == 1 else correct).model_dump_json()

    monkeypatch.setattr(HTTPProvider, "stream", stream)
    client.put("/api/settings", json={"selected": "acry", "llm": {"provider": "local", "model": "test"}})
    prompt = "温柔地朝我点一下头，随后露出微笑，再缓缓回到原来的姿势。"
    result = client.post("/api/motion", json={"catalog": catalog.model_dump(), "prompt": prompt}).json()
    assert result["source"] == "model" and result["attempts"] == len(calls) == 2
    assert "Tilt" in calls[-1] and "head.pitch" in calls[-1]
    assert result["motion"] == correct.model_dump()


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
