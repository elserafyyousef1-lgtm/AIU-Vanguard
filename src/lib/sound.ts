// src/lib/sound.ts
// ───────────────────────────────────────────────────────────
// Tiny reusable sound helper — three tiers:
//   • 'ding'    — /audio/bell.mp3, the two notes this site always had, with a soft tail and a small room, for REGULAR
//                 notifications: likes, comments, replies, messages… The same two notes, plain, stand in
//                 for it until the file is here.
//   • 'notify'  — /audio/notify.mp3 (the "Attention survivor, the system has been updated"
//                 voice) — IMPORTANT events only: system updates, new content, promotions.
//   • 'welcome' — /audio/welcome.mp3 — once, on a user's first sign-in.
// Respects the user's `sound` preference and browser autoplay rules: a site may not make noise
// before the visitor touches it, so the opening voice waits for the first tap (playOpeningVoice).
// One sound at a time, in all open tabs together: whoever starts one says until when it lasts (BUSY).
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
let attempts = 0                                              // opening voices asked for, answer still open
const cache: Partial<Record<VoiceName, HTMLAudioElement>> = {}
const spoken = new Set<VoiceName>()                           // voices really heard in this tab
let audioCtx: AudioContext | null = null

const BUSY = 'aiu-sound-until'
const VOICE_AT = 'aiu-voice-at'                               // when a voice last started, in any tab
let myTurn = 0                                                // the same, for a browser with no room in localStorage
const until = () => { try { return Math.max(myTurn, Number(localStorage.getItem(BUSY)) || 0) } catch { return myTurn } }
/** Something is being heard right now: here, or in another tab of the site. Always ends by itself, whatever goes wrong. */
const busy = () => until() > Date.now() && until() < Date.now() + 15_000
/** Takes the turn for `ms`. The returned function gives it back early. */
function take(ms: number): () => void {
  const mine = myTurn = Date.now() + ms + Math.random()       // never the same twice, so nobody gives back another's turn
  try { localStorage.setItem(BUSY, String(mine)) } catch { /* private mode */ }
  return () => {
    if (myTurn === mine) myTurn = 0
    try { if (localStorage.getItem(BUSY) === String(mine)) localStorage.removeItem(BUSY) } catch { /* private mode */ }
  }
}

/** The same news reaches every open tab in the same moment: only one of them gets to start a sound. */
function alone(start: () => void) {
  if (!navigator.locks) return start()                        // old browsers: `busy` alone has to do
  void navigator.locks.request('aiu-sound', { ifAvailable: true }, lock => {
    if (!lock) return
    start()
    return new Promise<void>(done => setTimeout(done, 400))   // by then every tab can read BUSY
  }).catch(() => { /* the page is closing */ })
}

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
  if (audioCtx.state !== 'running') audioCtx.resume().catch(() => { /* not allowed yet */ })
  return audioCtx
}

const running = () => audioCtx?.state === 'running'

// The bell is kept decoded in memory and played through WebAudio: an <audio> element would be refused by an iPhone
// outside a tap, and would start late on a slow phone.
let bell: Promise<AudioBuffer | null> | null = null
const loadBell = (ctx: AudioContext) => bell ??= fetch('/audio/bell.mp3')
  .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer() })
  .then(b => ctx.decodeAudioData(b))
  .catch(() => { bell = null; return null })                  // a fresh try next time
const wait = (ms: number) => new Promise<null>(done => setTimeout(() => done(null), ms))

async function ding() {
  try {
    const ctx = context()
    // Not allowed to sound yet: drop it. Otherwise every missed ding waits and they all ring together on the next tap.
    if (!running()) await Promise.race([ctx.resume(), wait(500)])
    if (!running()) return
    const ready = await Promise.race([loadBell(ctx), wait(400)])
    if (ready) {
      const src = ctx.createBufferSource()
      src.buffer = ready
      src.connect(ctx.destination)
      src.start()
      return
    }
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
  let giveBack = take(8000)
  const a = el(name)
  // A slow connection, or a tab in the background that may not load sound: give up, or it speaks long after the news.
  const tooLate = setTimeout(() => a.pause(), 6000)
  try {
    a.currentTime = 0
    await a.play()
    clearTimeout(tooLate)
    giveBack(); giveBack = take(6000)                         // it starts now; both voices last 5 seconds
    a.onended = giveBack
    spoken.add(name)
    try { localStorage.setItem(VOICE_AT, String(Date.now())) } catch { /* private mode */ }
    return true
  } catch {                              // autoplay still blocked, or the file did not load
    clearTimeout(tooLate); giveBack()
    if (a.error) delete cache[name]      // a fresh try next time
    return false
  }
}

/** Play a named sound now. Skipped if the user muted sound or has not touched the page yet. */
export function playSound(name: SoundName) {
  if (typeof window === 'undefined' || !soundOn() || !unlocked) return
  alone(() => {
    if (busy()) return
    const chime = () => { take(1500); void ding() }
    // A background tab that has not spoken yet is not allowed to load the voice.
    if (name === 'ding' || (document.hidden && !spoken.has(name))) chime()
    // An iPhone refuses a voice outside a tap: then the soft ding, never silence.
    else void speak(name).then(ok => { if (!ok && !busy()) chime() })
  })
}

/** Keeps the site quiet while a voice message is recorded or heard. The returned function ends it. */
export function holdSounds(): () => void {
  let giveBack = take(9000)
  const again = setInterval(() => { giveBack = take(9000) }, 6000)
  return () => { clearInterval(again); giveBack() }
}

/** Milliseconds since a voice was last heard, in any tab. */
export const sinceVoice = () => { try { return Date.now() - (Number(localStorage.getItem(VOICE_AT)) || 0) } catch { return Infinity } }

const said = new Set<string>()                                // the same, for a browser with no room in localStorage
export const heard = (key: string) => { try { return said.has(key) || localStorage.getItem(key) !== null } catch { return false } }
const markHeard = (key: string) => { said.add(key); try { localStorage.setItem(key, '1') } catch { /* private mode */ } }

/**
 * The one voice a visitor hears when they open the site. Plays once per `key` on this device, and is
 * only marked as heard when it really played: a phone that refuses sound gets it on the next tap.
 */
export function playOpeningVoice(name: VoiceName, key: string) {
  if (typeof window === 'undefined' || !soundOn() || opening || heard(key)) return
  opening = { name, key }
  if (!document.hidden) alone(() => { void tryOpening() })   // on a tap it is asked directly: an iPhone allows it only inside the tap itself
}

async function tryOpening() {
  const o = opening
  if (!o) return
  if (!soundOn() || heard(o.key)) { opening = null; return }   // heard: another tab said it meanwhile
  // One tap is several events, and an iPhone may refuse the first and allow the next: our own open question
  // is no reason to stay silent. Any other sound is; then the turn comes with the next tap.
  // And nobody hears it from a tab in the background.
  if (document.hidden || (!attempts && busy())) return
  attempts++
  const played = await speak(o.name)
  attempts--
  if (played) { markHeard(o.key); if (opening === o) opening = null }
}

if (typeof window !== 'undefined') {
  // On a touch screen the press itself (pointerdown) does not count as permission to play sound; the
  // release and the click do. So listen to all of them and stop once nothing is waiting any more.
  const EVENTS = ['pointerup', 'touchend', 'click', 'keydown'] as const
  const onGesture = () => {
    // Not only the first time: an iPhone does not count the end of a scroll, and stops the sound after a call.
    if (!running()) { try { void loadBell(context()) } catch { /* no WebAudio */ } }
    unlocked = true
    if (opening) void tryOpening()
  }
  EVENTS.forEach(e => window.addEventListener(e, onGesture, { passive: true, capture: true }))
}
