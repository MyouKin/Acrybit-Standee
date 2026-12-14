"""Audio stays in memory. Heavy local models are initialised on first use."""

from __future__ import annotations

import asyncio
import io
import re
import threading
import wave
from functools import lru_cache
from typing import Protocol

import httpx
import numpy as np
from pydantic import Field

from backend.config import LOCAL, Schema, Speech, Voice

ZH = LOCAL / "models/vits-melo-tts-zh_en"
ASR = LOCAL / "models/whisper-tiny"
_tts_lock = threading.Lock()
_asr_lock = threading.Lock()


class Utterance(Schema):
    text: str = Field(min_length=1, max_length=450)
    speed: float = Field(default=1, ge=0.6, le=1.6)
    energy: float = Field(default=0.7, ge=0, le=1)


class SpeechProvider(Protocol):
    async def speak(self, text: str, speed: float) -> bytes: ...


def wav(samples: np.ndarray, sample_rate: int) -> bytes:
    samples = np.asarray(samples, dtype=np.float32)
    peak = np.max(np.abs(samples), initial=0)
    if peak > 0:
        samples *= 0.82 / peak
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sample_rate)
        f.writeframes((samples.clip(-1, 1) * 32767).astype("<i2").tobytes())
    return out.getvalue()


class MockSpeech:
    """Soft unvoiced noise shaped like syllables for offline envelope tests."""

    async def speak(self, text, speed):
        rate = 16000
        seconds = min(7, max(0.45, len(text) * 0.155 / speed))
        t = np.arange(int(seconds * rate), dtype=np.float32) / rate
        env = np.maximum(0, np.sin(t * 34 * speed)) ** 2 * np.sin(np.pi * t / seconds)
        noise = np.random.default_rng(42).normal(size=len(t))
        return wav(np.convolve(noise, np.ones(15) / 15, mode="same") * env, rate)


@lru_cache(maxsize=1)
def chinese_voice():
    if not (ZH / "model.onnx").is_file():
        raise RuntimeError("尚未安装中文语音包")
    import sherpa_onnx as s

    vits = s.OfflineTtsVitsModelConfig(
        model=str(ZH / "model.onnx"), tokens=str(ZH / "tokens.txt"), lexicon=str(ZH / "lexicon.txt")
    )
    rules = ",".join(str(ZH / f) for f in ["date.fst", "number.fst", "phone.fst", "new_heteronym.fst"])
    cfg = s.OfflineTtsConfig(model=s.OfflineTtsModelConfig(vits=vits, num_threads=3), rule_fsts=rules)
    if not cfg.validate():
        raise RuntimeError("中文语音包校验失败")
    return s.OfflineTts(cfg)


def synthesize(text: str, speed: float, language="auto"):
    with _tts_lock:
        if language == "ja" or (language == "auto" and re.search(r"[ぁ-んァ-ヺ]", text)):
            import pyopenjtalk

            samples, rate = pyopenjtalk.tts(text, speed=speed)
        else:
            audio = chinese_voice().generate(text, sid=0, speed=speed)
            samples, rate = audio.samples, audio.sample_rate
        if not len(samples):
            raise ValueError("没有可朗读的内容")
        return wav(samples, rate)


class LocalSpeech:
    def __init__(self, lang):
        self.lang = lang

    async def speak(self, text, speed):
        return await asyncio.to_thread(synthesize, text, speed, self.lang)


class OpenAISpeech:
    def __init__(self, cfg: Speech, voice: Voice, secret: str):
        self.cfg, self.voice, self.secret = cfg, voice, secret

    async def speak(self, text, speed):
        headers = {"Authorization": "Bearer " + self.secret} if self.secret else {}
        async with httpx.AsyncClient(trust_env=False, timeout=httpx.Timeout(45, connect=6)) as client:
            resp = await client.post(
                self.cfg.base_url + "/audio/speech",
                headers=headers,
                json={
                    "model": self.cfg.model,
                    "voice": self.voice.voice or self.cfg.voice,
                    "input": text,
                    "speed": speed,
                    "response_format": "wav",
                },
            )
            resp.raise_for_status()
            if not (16 < len(resp.content) < 30 * 1024**2):
                raise ValueError("音频长度异常")
            return resp.content


async def speech(cfg: Speech, req: Utterance, voice: Voice, secret: str):
    engine: SpeechProvider = {
        "local": LocalSpeech(cfg.language),
        "mock": MockSpeech(),
        "openai": OpenAISpeech(cfg, voice, secret),
    }[cfg.provider]
    speed = max(0.55, min(1.8, cfg.speed * voice.speed * req.speed))
    return await engine.speak(req.text, speed)


@lru_cache(maxsize=1)
def recognizer(size="tiny"):
    if size == "sensevoice":
        import sherpa_onnx

        folder = ASR.parent / "sensevoice"
        return sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(folder / "model.int8.onnx"),
            tokens=str(folder / "tokens.txt"),
            language="auto",
            use_itn=True,
            num_threads=3,
        )
    from faster_whisper import WhisperModel

    folder = ASR if size == "tiny" else ASR.parent / "whisper-small"
    if not (folder / "model.bin").is_file():
        raise RuntimeError("尚未安装本地语音识别模型")
    return WhisperModel(str(folder), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)


def decode_16k(audio: bytes) -> np.ndarray:
    # Decode only an in-memory recording, and cap the decoded duration as well as the upload.
    import av

    frames, count = [], 0
    with av.open(io.BytesIO(audio), mode="r", options={"protocol_whitelist": "pipe"}) as container:
        resample = av.AudioResampler(format="flt", layout="mono", rate=16000)
        for packet in container.decode(audio=0):
            for frame in resample.resample(packet):
                count += frame.samples
                if count > 16000 * 31:
                    raise ValueError("录音过长")
                frames.append(frame.to_ndarray().ravel())
        frames.extend(frame.to_ndarray().ravel() for frame in resample.resample(None))
    if not frames:
        raise ValueError("没有收到录音")
    return np.concatenate(frames)


def transcribe(audio: bytes, language: str, size="tiny") -> str:
    if len(audio) < 1200 or len(audio) > 4 * 1024**2:
        raise ValueError("请录制 0.3 到 30 秒的语音")
    with _asr_lock:
        if size == "sensevoice":
            model = recognizer(size)
            stream = model.create_stream()
            stream.accept_waveform(16000, decode_16k(audio))
            model.decode_stream(stream)
            return stream.result.text.strip()[:1000]
        segments, _info = recognizer(size).transcribe(
            decode_16k(audio),
            language=None if language == "auto" else language,
            beam_size=3,
            condition_on_previous_text=False,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 450, "speech_pad_ms": 220},
            initial_prompt="你好，今天怎么样？" if language == "zh" else None,
        )
        return "".join(s.text for s in segments).strip()[:1000]
