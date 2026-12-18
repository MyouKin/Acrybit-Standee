export type Character = {
  preview?: string
  reused?: boolean
  id: string
  name: string
  kind: 'live2d' | 'portrait' | 'procedural'
  model: string
  alt: string
  credit: string
  greeting: string
}
export type Behavior = {
  default_emotion: string
  amplitude: number
  blink_seconds: number
  breath: number
  expression: number
  activity: number
  idle: boolean
  proactive_minutes: number
  absent: 'rest' | 'sleep' | 'idle'
  tempo: number
  styles: Record<string, number>
}
export type Profile = {
  name: string
  persona: string
  memory: string
  behavior: Behavior
  voice: { voice: string; speed: number }
  parameter_map: Record<string, string>
}
export type Settings = {
  selected: string
  llm: {
    provider: 'mock' | 'local' | 'llama' | 'openai' | 'ollama'
    base_url: string
    model: string
    temperature: number
    context: number
    max_tokens: number
    vision: boolean
    autonomous: boolean
    cpu_only: boolean
  }
  speech: {
    asr: 'tiny' | 'small' | 'sensevoice'
    provider: 'mock' | 'local' | 'openai'
    enabled: boolean
    language: 'auto' | 'zh' | 'ja'
    base_url: string
    model: string
    voice: string
    speed: number
    volume: number
  }
  llm_key_set: boolean
  speech_key_set: boolean
}
export type ComponentID = 'tracker' | 'speech' | 'small' | 'sense' | 'demo' | 'creator' | 'binder'
export type Installation = {
  name: ComponentID | ''
  status: 'idle' | 'installing' | 'cancelling' | 'failed' | 'cancelled' | 'done'
  free_gib: number
}
export type Data = {
  creator: boolean
  binder: boolean
  visuals: Record<string, unknown>
  settings: Settings
  characters: Character[]
  sdk: boolean
  tracker: boolean
  errors: string[]
  speech: { sensevoice: boolean; zh: boolean; ja: boolean; asr: boolean; small: boolean }
  local_models: { id: string; name: string }[]
}
export type HistoryItem = { role: 'user' | 'assistant'; content: string; created: number }
export type Details = {
  project?: { source: string; poses: boolean } | null
  profile: Profile
  history: HistoryItem[]
  motions: { id: string; motion: Motion }[]
}
export type Curve = {
  parameter: string
  mode: 'absolute' | 'additive'
  keyframes: { t_ms: number; value: number }[]
}
export type Motion = { name: string; duration_ms: number; curves: Curve[] }
export type Parameter = {
  id: string
  min: number
  max: number
  default: number
  current: number
  semantic: string
  writable: boolean
}
export type Catalog = { parameters: Parameter[]; motions: string[]; expressions: string[] }
export type Capabilities = Catalog & { parts: string[]; hitAreas: string[]; physics: boolean; pose: boolean }
export type Gesture =
  | 'nod'
  | 'shake'
  | 'head_tilt'
  | 'smile'
  | 'surprise'
  | 'shy'
  | 'think'
  | 'sleepy'
  | 'sigh'
  | 'happy_eyes'
  | 'wink'
  | 'look_left'
  | 'look_right'
  | 'impatient'
  | 'blink'
  | 'look_up'
  | 'look_down'
export type Reaction = {
  emotion: { name: string; intensity: number }
  behavior: { gesture: Gesture; intensity: number; duration_ms: number }[]
  speech_style: { speed: number; energy: number }
  motion: Motion | null
}
export type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'warning'; message: string }
  | { type: 'behavior'; value: Reaction }
  | { type: 'done' }
export type Framing = 'full' | 'upper'
export type Display = {
  width: number
  height: number
  fps: number
  format: 'jpeg' | 'rgb565' | 'png'
  quality: number
}
export type HostDisplayEvent =
  | { type: 'demand'; frames: number; poses: number; p4?: boolean; display: Display; view: Framing }
  | { type: 'button'; button: 'tap' | 'stop' }
  | { type: 'touch' | 'p4touch'; x: number; y: number }

export type Device = {
  code: string
  lan: boolean
  urls: string[]
  device_count: number
  dropped: number
  display: Display
}
export type WindowInfo = {
  openP4?: boolean
  width: number
  height: number
  pin: boolean
  framed: boolean
  composited: boolean
  wayland: boolean
  studio: boolean
  fullscreen: boolean
}
export type WindowResult = Promise<WindowInfo>
declare global {
  interface Window {
    stand?: {
      info(): WindowResult
      studio(on: boolean): WindowResult
      pin(on: boolean): WindowResult
      streaming(on: boolean): WindowResult
      frame(on: boolean): WindowResult
      resize(w: number, h: number): WindowResult
      minimize(): void
      fullscreen(): WindowResult
      close(): void
      simulator(code: string, lab?: boolean): void
    }
  }
}
