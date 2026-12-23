// src/lib/sound.ts
// ───────────────────────────────────────────────────────────
// Tiny reusable sound helper — three tiers:
//   • 'ding'    — soft synthesized two-tone chime (WebAudio, no file) for REGULAR
//                 notifications: likes, comments, replies, messages… like any site.
//   • 'notify'  — /audio/notify.mp3 (the "Attention survivor, the system has been updated"
//                 voice) — IMPORTANT events only: system updates, new content, promotions.
//   • 'welcome' — /audio/welcome.mp3 — once, on a user's first sign-in.
// Respects the user's `sound` preference and browser autoplay rules: a site may not make noise
// before the visitor touches it, so the opening voice waits for the first tap (playOpeningVoice).
// ───────────────────────────────────────────────────────────
import { useUserStore } from '@/lib/store'

type VoiceName = 'notify' | 'welcome'
type SoundName = 'ding' | VoiceName

const SRC: Record<VoiceName, string> = {
  notify: '/audio/notify.mp3',   // "Attention survivor…" — important events only
  welcome: '/audio/welcome.mp3', // fanfare — first sign-in / registration
}

let unlocked = false
let opening: { name: VoiceName; key: string } | null = null   // waiting for the first tap
const cache: Partial<Record<VoiceName, HTMLAudioElement>> = {}
let audioCtx: AudioContext | null = null

function soundOn(): boolean {
  try { return useUserStore.getState().settings.sound !== false } catch { return true }
}

function el(name: VoiceName): HTMLAudioElement {
  let a = cache[name]
  if (!a) {
    a = new Audio(SRC[name])
    a.preload = 'auto'
    a.volume = name === 'welcome' ? 0.7 : 0.6
    cache[name] = a
  }
  return a
}

function context(): AudioContext {
  audioCtx = audioCtx || new (window.AudioContext || (window as any).webkitAudioContext)()
  if (audioCtx.state === 'suspended') void audioCtx.resume()
  return audioCtx
}

// Soft two-tone "dun-ding" chime — synthesized, so no audio file is needed.
function ding() {
  try {
    const ctx = context()
    const t0 = ctx.currentTime
    ;[[880, 0], [1174.66, 0.09]].forEach(([freq, dt]) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq as number
      gain.gain.setValueAtTime(0.0001, t0 + (dt as number))
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + (dt as number) + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + (dt as number) + 0.45)
      osc.connect(gain).connect(ctx.destination)
      osc.start(t0 + (dt as number))
      osc.stop(t0 + (dt as number) + 0.5)
    })
  } catch { /* ignore */ }
}

async function speak(name: VoiceName): Promise<boolean> {
  try {
    const a = el(name)
    a.currentTime = 0
    await a.play()
    return true
  } catch { return false }   // autoplay still blocked, or the file did not load
}

/** Play a named sound now. Skipped if the user muted sound or has not touched the page yet. */
export function playSound(name: SoundName) {
  if (typeof window === 'undefined' || !soundOn() || !unlocked) return
  if (name === 'ding') ding()
  else void speak(name)
}

const heard = (key: string) => { try { return localStorage.getItem(key) !== null } catch { return false } }
const markHeard = (key: string) => { try { localStorage.setItem(key, '1') } catch { /* private mode */ } }

/**
 * The one voice a visitor hears when they open the site. Plays once per `key` on this device, and is
 * only marked as heard when it really played: a phone that refuses sound gets it on the next tap.
 */
export function playOpeningVoice(name: VoiceName, key: string) {
  if (typeof window === 'undefined' || !soundOn() || opening || heard(key)) return
  opening = { name, key }
  void tryOpening()
}

async function tryOpening() {
  const o = opening
  if (!o) return
  if (!soundOn() || heard(o.key)) { opening = null; return }   // heard: another tab said it meanwhile
  if (await speak(o.name)) { markHeard(o.key); if (opening === o) opening = null }
}

if (typeof window !== 'undefined') {
  // On a touch screen the press itself (pointerdown) does not count as permission to play sound; the
  // release and the click do. So listen to all of them and stop once nothing is waiting any more.
  const EVENTS = ['pointerup', 'touchend', 'click', 'keydown'] as const
  const onGesture = () => {
    if (!unlocked) { unlocked = true; try { context() } catch { /* no WebAudio */ } }
    if (opening) void tryOpening()
  }
  EVENTS.forEach(e => window.addEventListener(e, onGesture, { passive: true, capture: true }))
}
