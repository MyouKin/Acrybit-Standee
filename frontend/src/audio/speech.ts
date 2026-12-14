import { json, request } from '../network/api'
import { clamp, lerp } from '../motion/pose'
import type { Settings } from '../network/types'

import type { SpeechCue } from '../compositor/subtitle'

export type AudioMotion = { level: number; form: number; speaking: boolean; time: number }
export interface AudioMotionProvider {
  read(): AudioMotion
  stop(): void
}
type VoiceSettings = Settings['speech']

export class Speaker implements AudioMotionProvider {
  private context?: AudioContext
  private analyser?: AnalyserNode
  private gain?: GainNode
  private samples = new Float32Array(1024)
  private bands = new Uint8Array(512)
  private abort = new AbortController()
  private queue = Promise.resolve()
  queued = 0
  private active = new Map<AudioBufferSourceNode, { text: string; begin: number; end: number }>()
  cue?: SpeechCue
  failed = false
  private until = 0
  private beginning = 0
  private pending = ''
  private clock = 0
  private level = 0
  private form = 0
  speed = 1
  energy = 0.7
  constructor(private warn: (error: string) => void) {}
  get speaking() {
    return this.active.size > 0
  }
  async unlock() {
    if (!this.context) {
      const c = (this.context = new AudioContext())
      this.analyser = c.createAnalyser()
      this.analyser.fftSize = 1024
      this.analyser.smoothingTimeConstant = 0.52
      this.gain = c.createGain()
      this.analyser.connect(this.gain).connect(c.destination)
    }
    if (this.context.state === 'suspended') await this.context.resume()
  }
  style(speed: number, energy: number) {
    this.speed = speed
    this.energy = energy
  }
  feed(chunk: string, slug: string, cfg: VoiceSettings, flush = false) {
    if (!cfg.enabled || this.failed) return
    this.pending += chunk
    for (;;) {
      const boundary = this.pending.search(/[。！？!?\n]|[.](?=\s|$)/)
      const length =
        boundary >= 0
          ? Math.min(120, boundary + 1)
          : this.pending.length > 90
            ? 90
            : flush
              ? this.pending.length
              : 0
      if (!length) break
      const sentence = this.pending.slice(0, length).replace(/[*#`]/g, '').trim()
      this.pending = this.pending.slice(length)
      if (/[\p{L}\p{N}]/u.test(sentence)) this.speak(sentence, slug, cfg)
    }
  }
  speak(text: string, slug: string, cfg: VoiceSettings) {
    const { signal } = this.abort
    // Serial synthesis preserves sentence order. Decoded buffers are scheduled on the audio clock.
    this.queued++
    this.queue = this.queue
      .then(async () => {
        if (signal.aborted || this.failed) return
        await this.unlock()
        const ctx = this.context!
        // Keep a short lead for continuous playback and discard queued work on barge-in.
        while (!signal.aborted && this.until - ctx.currentTime > 8)
          await new Promise(ok => setTimeout(ok, 180))
        if (signal.aborted || this.failed) return
        const speed = this.speed,
          energy = this.energy
        const response = await request(
          'characters/' + slug + '/speech',
          json({ text, speed, energy }, 'POST', signal),
        )
        const buffer = await ctx.decodeAudioData(await response.arrayBuffer())
        if (signal.aborted) return
        const source = ctx.createBufferSource()
        source.buffer = buffer
        source.connect(this.analyser!)
        const t = Math.max(ctx.currentTime + 0.016, this.until)
        this.gain!.gain.setTargetAtTime(
          cfg.volume * (0.7 + 0.3 * this.energy) * (cfg.provider === 'mock' ? 0.09 : 1),
          t,
          0.01,
        )
        if (this.active.size === 0) this.beginning = t
        this.until = t + buffer.duration
        this.active.set(source, { text, begin: t, end: this.until })
        source.onended = () => {
          source.disconnect()
          this.active.delete(source)
        }
        source.start(t)
      })
      .catch(e => {
        if (!signal.aborted) {
          this.failed = true
          this.cue = undefined
          this.warn(e.message || '合成失败，继续文字对话')
        }
      })
      .finally(() => {
        if (!signal.aborted) this.queued--
      })
    return this.queue
  }
  read(): AudioMotion {
    const c = this.context,
      a = this.analyser
    this.cue = undefined
    if (!c || !a || !this.active.size || c.currentTime < this.beginning) {
      this.level = 0
      this.form = 0
      return { speaking: false, level: 0, form: 0, time: 0 }
    }
    for (const segment of this.active.values()) {
      if (c.currentTime >= segment.begin && c.currentTime < segment.end) {
        this.cue = {
          text: segment.text,
          fraction: (c.currentTime - segment.begin) / (segment.end - segment.begin),
        }
        break
      }
    }
    a.getFloatTimeDomainData(this.samples)
    a.getByteFrequencyData(this.bands)
    let power = 0,
      low = 0,
      high = 0
    for (const n of this.samples) power += n * n
    const rms = Math.sqrt(power / this.samples.length)
    for (let i = 2; i < 95; i++) {
      if ((i * c.sampleRate) / a.fftSize < 1050) low += this.bands[i]
      else high += this.bands[i]
    }
    const dt = clamp(c.currentTime - this.clock, 0, 0.08)
    this.clock = c.currentTime
    const target = clamp(Math.pow(Math.max(0, rms - 0.009) * 5.2, 0.68), 0, 1)
    this.level = lerp(this.level, target, 1 - Math.exp(-dt * (target > this.level ? 39 : 16)))
    this.form = lerp(
      this.form,
      clamp((high / (low + high + 1) - 0.59) * 4) * this.level,
      1 - Math.exp(-dt * 19),
    )
    return {
      speaking: c.currentTime < this.until,
      level: this.level,
      form: this.form,
      time: c.currentTime - this.beginning,
    }
  }
  stop() {
    this.abort.abort()
    this.abort = new AbortController()
    this.gain?.gain.cancelScheduledValues(0)
    for (const src of this.active.keys()) {
      src.stop()
      src.disconnect()
    }
    this.active.clear()
    this.queued = 0
    this.pending = ''
    this.queue = Promise.resolve()
    this.until = 0
    this.speed = 1
    this.energy = 0.7
    this.cue = undefined
    this.failed = false
  }
  dispose() {
    this.stop()
    void this.context?.close()
  }
}

export class Microphone {
  private recorder?: MediaRecorder
  private timer = 0
  private generation = 0
  private abort?: AbortController
  constructor(
    private result: (value: string, error?: string) => void,
    private finishing: () => void = () => {},
  ) {}
  async record() {
    this.cancel()
    const id = this.generation
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      video: false,
    })
    if (this.generation !== id) {
      stream.getTracks().forEach(t => t.stop())
      return
    }
    try {
      const recorder = (this.recorder = new MediaRecorder(stream))
      const chunks: Blob[] = []
      recorder.ondataavailable = e => {
        if (e.data.size) chunks.push(e.data)
      }
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop())
        if (this.generation !== id) return
        // A device can stop itself before the button or the time limit.
        if (this.recorder === recorder) {
          this.recorder = undefined
          clearTimeout(this.timer)
          this.finishing()
        }
        const abort = (this.abort = new AbortController())
        try {
          const res = await request('transcribe', {
            method: 'POST',
            body: new Blob(chunks, { type: recorder.mimeType }),
            signal: abort.signal,
          })
          const { text } = await res.json()
          if (this.generation === id) this.result(text, text ? undefined : '没有听清，靠近麦克风再试一次')
        } catch (e) {
          if (!abort.signal.aborted) this.result('', (e as Error).message)
        }
      }
      recorder.start(250)
      this.timer = window.setTimeout(() => this.finish(), 28000)
    } catch (error) {
      stream.getTracks().forEach(t => t.stop())
      throw error
    }
  }
  finish(report = true) {
    clearTimeout(this.timer)
    if (this.recorder) {
      if (report) this.finishing()
      if (this.recorder.state !== 'inactive') this.recorder.stop()
      this.recorder.stream.getTracks().forEach(t => t.stop())
      this.recorder = undefined
      return true
    }
    return false
  }
  cancel() {
    this.generation++
    this.abort?.abort()
    this.finish(false)
  }
}
