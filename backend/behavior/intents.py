"""Local, inspectable fallback for offline gestures and model errors."""

import re

from backend.behavior.motion import Catalog, Cue, Curve, Frame, Mood, Motion, Reaction, VoiceStyle, validate

# Each value is a signed fraction of the travel available from the actual neutral position.
STYLES = {
    "nod": ("轻轻点头", 1320, {"head.pitch": [-0.32, 0.12, -0.04], "body.pitch": [-0.10, 0.035, 0]}),
    "shake": (
        "摇摇头",
        1550,
        {"head.yaw": [-0.32, 0.31, -0.23, 0.12], "head.roll": [0.08, -0.07, 0.05, -0.04]},
    ),
    "head_tilt": ("侧耳倾听", 1580, {"head.roll": [-0.32, -0.37, -0.27], "head.pitch": [0.08, 0.1, 0.03]}),
    "smile": (
        "浅浅微笑",
        1750,
        {
            "mouth.form": [0.65, 0.8, 0.63],
            "eyes.smile": [0.4, 0.55, 0.4],
            "eyes.left_smile": [0.4, 0.55, 0.4],
            "eyes.right_smile": [0.4, 0.55, 0.4],
        },
    ),
    "surprise": (
        "有些惊讶",
        1490,
        {
            "brows.left": [0.65, 0.4, 0.22],
            "brows.right": [0.65, 0.4, 0.22],
            "mouth.open": [0.47, 0.36, 0.18],
            "head.pitch": [0.19, 0.12, 0.08],
        },
    ),
    "shy": (
        "害羞地低头",
        2230,
        {
            "head.pitch": [-0.16, -0.34, -0.22],
            "head.roll": [0.11, 0.23, 0.17],
            "gaze.x": [-0.53, -0.43, -0.2],
            "cheek": [0.49, 0.74, 0.59],
            "mouth.form": [0.18, 0.5, 0.36],
        },
    ),
    "think": (
        "思考一会儿",
        2350,
        {"head.roll": [0.25, 0.28, 0.26], "gaze.y": [0.45, 0.57, 0.38], "gaze.x": [0.28, 0.53, 0.32]},
    ),
    "sleepy": (
        "困意袭来",
        3150,
        {
            "eyes.left_open": [-0.48, -0.92, -0.67],
            "eyes.right_open": [-0.48, -0.92, -0.67],
            "head.pitch": [-0.12, -0.37, -0.15],
        },
    ),
    "sigh": (
        "轻声叹气",
        2480,
        {"breath": [0.73, 0.24, 0.08], "head.pitch": [0.11, -0.29, -0.14], "mouth.open": [0.09, 0.32, 0.13]},
    ),
    "happy_eyes": (
        "笑弯了眼",
        1710,
        {
            "eyes.left_open": [-0.83, -1, -0.86],
            "eyes.right_open": [-0.83, -1, -0.86],
            "eyes.left_smile": [0.7, 1, 0.8],
            "eyes.right_smile": [0.7, 1, 0.8],
            "eyes.smile": [0.7, 1, 0.8],
            "mouth.form": [0.52, 0.9, 0.65],
        },
    ),
    "wink": (
        "俏皮眨眼",
        980,
        {
            "eyes.left_open": [-0.98, -1, -0.13],
            "mouth.form": [0.38, 0.7, 0.64],
            "head.roll": [-0.1, -0.21, -0.17],
        },
    ),
    "blink": ("眨眨眼", 560, {"eyes.left_open": [-1, -1, -0.15], "eyes.right_open": [-1, -1, -0.15]}),
    "impatient": (
        "等得有些不耐烦",
        2160,
        {
            "head.yaw": [-0.19, -0.23, 0.16, 0.19],
            "gaze.x": [-0.69, -0.43, 0.59, 0.54],
            "mouth.form": [-0.36, -0.62, -0.5, -0.4],
            "brows.left": [-0.34, -0.24, -0.32, -0.28],
        },
    ),
}
for name, zh, axis, sign in [
    ("left", "左", "x", -1),
    ("right", "右", "x", 1),
    ("up", "上", "y", 1),
    ("down", "下", "y", -1),
]:
    STYLES["look_" + name] = (
        "向" + zh + "看",
        1880,
        {
            "gaze." + axis: [sign * 0.7, sign * 0.8, sign * 0.66],
            "head." + ("yaw" if axis == "x" else "pitch"): [sign * 0.19, sign * 0.36, sign * 0.28],
        },
    )


def requests_nod(text: str) -> bool:
    """Only constrain the pitch axis for an explicit, affirmative nod."""
    for clause in re.split(r"[，。！？、,;；.!?\n]", text):
        if re.search(
            r"(?<!特)别|勿|不要|不用|无需|不能|不想|不许|避免|禁止|停止|拒绝|不点|不是|"
            r"\b(?:not|no|never|without|avoid|don['’]t)\b|ない|ません|なよ",
            clause,
            re.IGNORECASE,
        ):
            continue
        if re.search(
            r"点了?(?:点|[一两二三几\d]?[下次])?头(?!晕|痛|疼|绪|发|部)|"
            r"(?<![a-z])nod(?:s|ded|ding)?(?![a-z])|うなず|頷",
            clause,
            re.IGNORECASE,
        ):
            return True
    return False


def intent(text: str) -> str:
    if requests_nod(text):
        return "nod"
    for pattern, name in [
        ("不耐烦|着急|等不及|impatient", "impatient"),
        ("害羞|脸红|不好意思|照れ|shy", "shy"),
        ("单眼|眨一只|wink|ウィンク", "wink"),
        ("笑眼|眯眼|笑弯|眯起", "happy_eyes"),
        ("眨|blink", "blink"),
        ("摇头|不对|shake", "shake"),
        ("歪头|侧头|tilt", "head_tilt"),
        ("叹气|难过|伤心|烦恼|好累|sigh", "sigh"),
        ("惊|哇|居然|surpris", "surprise"),
        ("困|睡|晚安|眠|sleep", "sleepy"),
        ("左|left", "look_left"),
        ("右|right", "look_right"),
        ("抬头|上方|向上|look up", "look_up"),
        ("低头|下方|向下|look down", "look_down"),
        ("思考|想一想|为什么|think|？|\\?", "think"),
        ("笑|开心|好棒|喜欢|谢谢|你好|早安|こんにちは|happy|smile", "smile"),
    ]:
        if re.search(pattern, text, re.IGNORECASE):
            return name
    return "head_tilt"


def reaction(text: str):
    gesture = intent(text)
    emotion = {
        "wink": "happy",
        "smile": "happy",
        "shy": "shy",
        "think": "curious",
        "impatient": "annoyed",
        "sleepy": "sleepy",
        "sigh": "sad",
        "surprise": "surprised",
        "happy_eyes": "happy",
    }.get(gesture, "neutral")
    return Reaction(
        emotion=Mood(name=emotion, intensity=0.67),
        behavior=[Cue(gesture=gesture, intensity=0.73, duration_ms=STYLES[gesture][1])],
        speech_style=VoiceStyle(speed=0.91 if emotion in ("sad", "sleepy", "shy") else 1.02),
    )


def procedural(text: str, catalog: Catalog) -> Motion:
    if re.search("手|胳膊|翅膀|抬腿|跳舞|wave|arm|wing", text, re.IGNORECASE):
        raise ValueError("没有与这个动作匹配的已绑定自由度，请在参数监视器检查模型能力")
    name, duration, tracks = STYLES[intent(text)]
    if re.search("轻|微|小幅|gentle", text, re.IGNORECASE):
        scale = 0.65
    else:
        scale = 1
    if re.search("慢|slow", text, re.IGNORECASE):
        duration = round(duration * 1.5)
    curves = []
    for p in catalog.supported().values():
        if p.semantic not in tracks:
            continue
        samples = [0, *tracks[p.semantic], 0]
        keys = [
            Frame(
                t_ms=round(i * duration / (len(samples) - 1)),
                value=round(v * scale * (p.max - p.default if v > 0 else p.default - p.min), 6),
            )
            for i, v in enumerate(samples)
        ]
        if any(k.value for k in keys):
            curves.append(Curve(parameter=p.id, keyframes=keys))
    if not curves:
        raise ValueError("此模型没有对应的参数映射，换个动作试试")
    return validate(Motion(name=name, duration_ms=duration, curves=curves), catalog)


def mock_reply(text: str, name: str, memory: str, catalog: Catalog) -> str:
    if re.search("记得|记忆|覚えて", text) and memory:
        return "我记得呀，" + memory[:90] + "。"
    if re.search("[ぁ-んァ-ヴ]", text):
        return f"おかえりなさい。{name}だよ。今日はどんな一日だった？"
    if re.search("叫什|你是谁", text):
        return f"我叫{name}，是你的桌面伙伴。"
    if re.search("点头|害羞|摇头|眨|歪头|不耐烦|向[左右上下]|[看抬举挥]手|微笑|左边|右边", text):
        try:
            procedural(text, catalog)
        except ValueError:
            return "现在的模型还做不到这个动作。试试让我轻轻点头吧。"
        return {
            "nod": "嗯，我在听。",
            "shy": "唔，别一直盯着我看嘛。",
            "wink": "这一下，有没有看到？",
            "impatient": "怎么还没好呀……我再等一小会儿。",
            "smile": "好呀，希望你也跟着笑了。",
            "shake": "嗯……这次我可没点头哦。",
        }.get(intent(text), "这样可以吗？")
    if re.search("累|难过|烦|后悔|失眠", text):
        return "今天辛苦了。先放松一下肩膀，我陪你歇一会儿。"
    if re.search("晚安|睡觉", text):
        return "晚安。今天的事先放到一边吧，明天见。"
    if re.search("你好|嗨|早安|hello|hi", text, re.IGNORECASE):
        return f"你好呀，我是{name}。今天想聊点什么？"
    return ["我在听呢。接下来发生了什么？", "好呀，我就待在这里陪你。", "让我想想……你更喜欢哪一种？"][
        sum(map(ord, text)) % 3
    ]
