from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import AsyncIterator

import httpx
from pydantic import Field

from backend.behavior.intents import mock_reply, procedural, reaction, requests_nod
from backend.behavior.motion import Catalog, Motion, Reaction, Workshop, retime, validate
from backend.config import Preferences, Profile, Schema
from backend.llm.local import LocalEngine
from backend.llm.providers import HTTPProvider
from backend.storage.store import Store

log = logging.getLogger("acrybit.dialogue")
MARK = "@@"
FAILURES = (
    httpx.HTTPError,
    RuntimeError,
    ValueError,
    OSError,
    KeyError,
    TypeError,
    AttributeError,
    IndexError,
    RecursionError,
)


class Chat(Schema):
    text: str = Field(min_length=1, max_length=3000)
    catalog: Catalog
    state: str = Field(default="idle", max_length=32)
    mood: str = Field(default="neutral", max_length=40)
    pose: dict[str, float] = Field(default_factory=dict, max_length=40)
    present: bool | None = None
    position: tuple[float, float] | None = None
    event: str = Field(default="message", max_length=100)
    scene: str = Field(default="", max_length=400)


def compact(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def controls(catalog: Catalog, limit: int) -> list:
    params = sorted(catalog.supported().values(), key=lambda p: not p.semantic)
    return [[p.id, p.min, p.max, p.default, round(p.current, 4), p.semantic] for p in params[:limit]]


def messages(profile: Profile, history: list[dict], chat: Chat, cfg: Preferences):
    llm = cfg.llm
    state = {
        "state": chat.state,
        "emotion": chat.mood,
        "pose": {k: round(v, 3) for k, v in chat.pose.items()},
        "event": chat.event,
        "motions": chat.catalog.motions[:16],
        "expressions": chat.catalog.expressions[:16],
        "parameters": controls(chat.catalog, min(32, llm.context // 140)),
    }
    if llm.provider in ("mock", "local") or llm.vision:
        state.update(present=chat.present, viewer=chat.position)
    if llm.vision and chat.scene:
        state["scene_summary"] = chat.scene
    rules = "先用角色口吻简短地自然回复。对白不含思考过程或括号内的动作旁白。不要声称执行没有的动作。"
    if llm.autonomous:
        rules += (
            "回答必须从一句非空对白开始。最后另起一行，输出 @@ 后跟单行 JSON 动作，不要代码块。例如\n我在听呢。\n"
            '@@{"emotion":{"name":"happy","intensity":0.7},"behavior":[{"gesture":"nod","intensity":0.6,'
            '"duration_ms":1200}],"speech_style":{"speed":1,"energy":0.6}}\n'
            "emotion.name 选 neutral happy shy sad surprised sleepy curious annoyed。"
            "gesture 选 nod shake head_tilt smile surprise shy think sleepy sigh happy_eyes wink "
            "look_left look_right look_up look_down impatient blink。只选可实现的动作，强度0至1。"
            "参数顺序为ID/最小/最大/默认/当前/语义。"
        )
    else:
        rules += "只输出对白。"
    # Leave headroom for structured output, including on small local models.
    budget = max(650, llm.context - min(llm.max_tokens, llm.context // 2))
    system = (
        f"你叫{profile.name}。{rules}\n人设：{profile.persona[: budget // 4]}\n"
        f"记忆：{profile.memory[: budget // 5]}\n状态：{compact(state)}"
    )
    remaining = budget - len(system) - len(chat.text)
    context = []
    for row in reversed(history):
        remaining -= len(row["content"]) + 8
        if remaining < 0:
            break
        context.append({"role": row["role"], "content": row["content"]})
    if context and context[-1]["role"] == "assistant":
        context.pop()
    return [{"role": "system", "content": system}, *reversed(context), {"role": "user", "content": chat.text}]


def extract_object(text: str) -> dict:
    start = text.find("{")
    if start < 0:
        raise ValueError("未返回 JSON")
    value, _ = json.JSONDecoder().raw_decode(text[start:])
    if not isinstance(value, dict):
        raise ValueError("返回的不是对象")  # noqa: TRY004 - malformed JSON payload, not Python arguments
    return value


class NoDialogue(ValueError):
    """A provider ended after a thought or gesture without any visible speech."""


async def visible_parts(provider, prompt):
    # Some OpenAI-compatible models put a leading reasoning block into content.
    # Hold its prefix across token boundaries and never send it to speech or history.
    prefix, looking, thinking = "", True, False
    total = 0
    async for part in provider.stream(prompt):
        total += len(part)
        if total > 64000:
            raise ValueError("响应过长")
        if not looking:
            yield part
            continue
        prefix += part
        stripped = prefix.lstrip()
        if not thinking and "<think>".startswith(stripped.lower()):
            continue
        if thinking or stripped.lower().startswith("<think>"):
            end = prefix.lower().find("</think>")
            if end < 0:
                thinking = True
                prefix = prefix[-7:]
                continue
            prefix = prefix[end + 8 :].lstrip()
            thinking = False
            if not prefix:
                continue
        looking = False
        yield prefix
    if looking and not thinking and prefix.strip() and not prefix.lstrip().lower().startswith("<think"):
        yield prefix


def dialogue_from_envelope(raw: str) -> tuple[str, str]:
    """Recover JSON-only replies or reversed action/dialogue order."""
    start = raw.find("{")
    if start < 0:
        return "", ""
    try:
        obj, size = json.JSONDecoder().raw_decode(raw[start:])
    except (ValueError, RecursionError):
        return "", ""
    if not isinstance(obj, dict):
        return "", ""
    reply = obj.get("text")
    if not isinstance(reply, str) or not reply.strip():
        # If there was no text key, only accept natural language after the object.
        reply = raw[start + size :].strip().strip("\x60").strip()
        if reply.startswith(("@@", "{", "[")):
            reply = ""
    return reply, compact(obj)


def validated_reaction(meta: dict, request: Chat) -> Reaction:
    try:
        result = Reaction.model_validate({k: v for k, v in meta.items() if k != "text"})
        if result.motion:
            validate(result.motion, request.catalog)
        return result
    except ValueError:
        return reaction(request.text)


class MockProvider:
    def __init__(self, chat: Chat, profile: Profile):
        self.text = mock_reply(chat.text, profile.name, profile.memory, chat.catalog)
        self.behavior = reaction(chat.text)

    async def stream(self, messages: list[dict], *, structured=False):
        for i in range(0, len(self.text), 2):
            yield self.text[i : i + 2]
            await asyncio.sleep(0.048)
        yield MARK + self.behavior.model_dump_json()


class Dialogue:
    def __init__(self, store: Store, local: LocalEngine):
        self.store, self.local = store, local

    def provider(self, cfg: Preferences):
        return HTTPProvider(cfg.llm, self.store.secret("llm", cfg.llm), self.local)

    async def chat(self, slug: str, profile: Profile, req: Chat) -> AsyncIterator[dict]:
        cfg = self.store.preferences()
        prompt = messages(profile, self.store.history(slug, 120), req, cfg)
        fallback = MockProvider(req, profile)
        provider = fallback if cfg.llm.provider == "mock" else self.provider(cfg)
        text, buffer, metadata = "", "", ""
        envelope, tagged = None, False
        try:
            async for part in visible_parts(provider, prompt):
                if len(text) + len(buffer) + len(metadata) + len(part) > 64000:
                    raise ValueError("响应过长")
                if tagged:
                    metadata += part
                    continue
                buffer += part
                if envelope is None and buffer.strip():
                    envelope = buffer.lstrip().startswith(("{", "`"))
                if envelope or envelope is None:
                    continue
                if MARK in buffer:
                    chunk, metadata = buffer.split(MARK, 1)
                    tagged, buffer = True, ""
                else:
                    # Keep a possible split delimiter out of the subtitle and TTS queue.
                    size = len(buffer) - int(buffer.endswith("@"))
                    chunk, buffer = buffer[:size], buffer[size:]
                if chunk:
                    text += chunk
                    yield {"type": "delta", "text": chunk}
            if envelope:
                reply, obj = dialogue_from_envelope(buffer)
                if reply or obj:
                    buffer, metadata = reply, obj
                elif re.match(r'^\s*(?:\x60{3}(?:json)?\s*)?\{\s*"(text|behavior|emotion|motion)"', buffer):
                    buffer = ""
            if tagged and not text.strip():
                buffer, _ = dialogue_from_envelope(metadata)
            if buffer.strip():
                text += buffer
                yield {"type": "delta", "text": buffer}
            if not text.strip() and cfg.llm.provider == "local":
                # One short local retry only. Never repeat a possibly billed HTTP request.
                log.info("local chat: no visible dialogue, requesting plain text")
                plain = [
                    {
                        "role": "system",
                        "content": f"你叫{profile.name}。{profile.persona[:400]}。记忆：{profile.memory[:200]}。"
                        "现在只说一两句对白，直接回答，不要动作、标记、JSON 或分析。",
                    },
                    *(prompt[-3:-1] if len(prompt) >= 4 else []),
                    prompt[-1],
                ]
                recovered = ""
                async for token in visible_parts(provider, plain):
                    recovered += token
                    if MARK in recovered or len(recovered) >= 1400:
                        break
                recovered = recovered.split(MARK)[0].strip()
                if recovered.startswith(("{", "\x60\x60\x60")):
                    recovered, _ = dialogue_from_envelope(recovered)
                if recovered:
                    text = recovered
                    yield {"type": "delta", "text": text}
            if not text.strip():
                raise NoDialogue("回复为空")
        except FAILURES as exc:
            # Keep private tokens, prompts and raw server responses out of application logs.
            status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            log.warning("dialogue: %s %s %s", cfg.llm.provider, type(exc).__name__, status or "")
            why = "模型没有返回对白" if isinstance(exc, NoDialogue) else "模型服务暂时不可用"
            if cfg.llm.provider == "local" and isinstance(exc, RuntimeError):
                why = str(exc)[:55]
            if status in {401, 403}:
                why = "模型服务未授权，请检查密钥"
            elif status in {400, 413, 422}:
                why = "模型未接受请求，请检查上下文长度和服务设置"
            yield {
                "type": "warning",
                "message": why + "，本轮使用离线演示。"
                if not text.strip()
                else "模型连接中断，已保留收到的部分。",
            }
            if not text.strip():
                text, metadata = fallback.text, fallback.behavior.model_dump_json()
                for i in range(0, len(text), 2):
                    yield {"type": "delta", "text": text[i : i + 2]}
                    await asyncio.sleep(0.045)
        try:
            response = validated_reaction(extract_object(metadata), req)
        except (ValueError, RecursionError):
            response = reaction(req.text)
        self.store.append_turn(slug, req.text, text.strip())
        yield {"type": "behavior", "value": (response if cfg.llm.autonomous else Reaction()).model_dump()}
        yield {"type": "done"}

    async def generate(self, req: Workshop):
        cfg = self.store.preferences()
        method = "offline"
        nod = req.catalog.nod_axis() if requests_nod(req.prompt) else None
        if cfg.llm.provider != "mock":
            model = self.provider(cfg)
            requirement = ""
            if nod:
                requirement = (
                    f"点头必须用 {nod.id}（{nod.semantic}）向下再回正，"
                    f"中间至少一个负偏移，可参考 {(nod.min - nod.default) * 0.3:g}。"
                )
            inputs = [
                {
                    "role": "system",
                    "content": (
                        "根据用户动作只返回一个 JSON 对象，格式为 "
                        '{"name":"动作名称","duration_ms":1500,"curves":[{"parameter":"真实ID",'
                        '"mode":"additive","keyframes":[{"t_ms":0,"value":0},{"t_ms":650,"value":数值},'
                        '{"t_ms":1500,"value":0}]}]}。仅用下列真实参数 [ID,最小,最大,默认,当前,语义]。'
                        "只需1至3条曲线，3至5个关键帧，持续800至4000毫秒，时间严格递增。value 是相对默认值的偏移，"
                        "加上默认值不能越界。首末时间必须为0和总时长且值均为0。每秒变化不超过整个范围的3倍。"
                        "head.roll 歪头，head.yaw 转头与 gaze.x 视线均向屏幕左为负、右为正，"
                        "head.pitch 俯仰与 gaze.y 视线均向下为负、向上为正。"
                        f"{requirement}"
                        '没有必要的自由度就返回 {"unsupported":true}。\n'
                        + compact(controls(req.catalog, min(180, cfg.llm.context // 75)))
                    ),
                },
                {"role": "user", "content": req.prompt},
            ]
            for attempt in range(2):
                raw = ""
                try:
                    async for token in model.stream(inputs, structured=True):
                        raw += token
                        if len(raw) > 65536:
                            raise ValueError("输出过长")
                    doc = extract_object(raw)
                    if doc.get("unsupported"):
                        break
                    motion = Motion.model_validate(doc)
                    checked = retime(motion, req.catalog, req.strength, req.tempo)
                    if nod and not checked.dips_below_neutral(nod):
                        raise ValueError(requirement)
                    return {"source": "model", "attempts": attempt + 1, "motion": checked, "base": motion}
                except ValueError as err:
                    inputs.extend(
                        [
                            {"role": "assistant", "content": raw[:1400]},
                            {"role": "user", "content": "请纠正以下错误，只返回完整 JSON。" + str(err)[:260]},
                        ]
                    )
                except FAILURES:
                    break
            method = "fallback"
        motion = procedural(req.prompt, req.catalog)
        return {
            "source": method,
            "motion": retime(motion, req.catalog, req.strength, req.tempo),
            "base": motion,
        }
