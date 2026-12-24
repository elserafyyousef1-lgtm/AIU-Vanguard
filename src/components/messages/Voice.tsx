'use client'
// src/components/messages/Voice.tsx — record a voice message, and play one.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowUp, Loader2, Mic, Pause, Play, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { holdSounds } from '@/lib/sound'
import { Avatar } from '@/components/ui/Avatar'
import css from './voice.module.css'

export interface Clip { blob: Blob; secs: number; wave: string }
const MAX_SECS = 180                 // the database refuses more
const BARS = 34                      // moving lines while recording
const WAVE = 40                      // lines of a sent message, each one hex digit: how loud that part was
const FLAT = '2'.repeat(WAVE)
/** The shape of the voice, drawn from how loud it really was. The loudest part is always full height. */
const shape = (all: number[]) => {
  const top = Math.max(...all, 1.5)
  return Array.from({ length: WAVE }, (_, i) => {
    const a = Math.floor(i * all.length / WAVE), part = all.slice(a, Math.max(a + 1, Math.floor((i + 1) * all.length / WAVE)))
    return Math.max(1, Math.round(15 * (Math.max(0, ...part) / top) ** .8)).toString(16)
  }).join('')
}
// AAC first: every phone can play it. The others are for browsers that cannot record it.
const TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
/** The file ending that goes with a recording. */
export const clipExt = (type: string) => (type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm')
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

let current: HTMLAudioElement | null = null          // the one voice message being heard

/** Takes the place of the writing box. It records from the moment it appears; leaving it throws the recording away. */
export function VoiceRecorder({ onSend, onClose }: { onSend: (clip: Clip) => void; onClose: (why?: string) => void }) {
  const [state, setState] = useState<'asking' | 'on' | 'done'>('asking')
  const [secs, setSecs] = useState(0)
  const [levels, setLevels] = useState<number[]>([])
  const rec = useRef<MediaRecorder | null>(null)
  const clip = useRef<Clip | null>(null)
  const sendWhenReady = useRef(false)
  const say = useRef({ onSend, onClose })
  say.current = { onSend, onClose }

  const finish = () => {
    const c = clip.current
    if (!c) return
    if (c.secs < 1 || !c.blob.size) say.current.onClose('The recording was too short.')
    else say.current.onSend({ ...c, secs: Math.min(MAX_SECS, Math.round(c.secs)) })
  }

  useEffect(() => {
    let left = false, stream: MediaStream | null = null, ctx: AudioContext | null = null, timer = 0
    current?.pause()
    const giveBack = holdSounds()                     // no ding in the middle of the recording
    const release = () => { clearInterval(timer); stream?.getTracks().forEach(t => t.stop()); void ctx?.close().catch(() => {}); ctx = null; giveBack() }
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        if (left) { release(); return }
        const r = new MediaRecorder(stream, { mimeType: TYPES.find(t => MediaRecorder.isTypeSupported(t)), audioBitsPerSecond: 32_000 })
        const parts: Blob[] = [], all: number[] = []
        let from = performance.now()
        r.ondataavailable = e => { if (e.data.size) parts.push(e.data) }
        r.onstop = () => {                            // sent, or the time is up, or a phone call took the microphone
          release()
          if (left) return
          clip.current = { blob: new Blob(parts, { type: r.mimeType.split(';')[0] }), secs: (performance.now() - from) / 1000, wave: shape(all) }
          setState('done')
          if (sendWhenReady.current) finish()
        }
        ctx = new AudioContext()
        const ear = ctx.createAnalyser(), wave = new Uint8Array(ear.fftSize = 2048)
        ctx.createMediaStreamSource(stream).connect(ear)
        r.start()
        from = performance.now()
        rec.current = r
        setState('on')
        timer = window.setInterval(() => {
          const s = (performance.now() - from) / 1000
          ear.getByteTimeDomainData(wave)
          all.push(Math.sqrt(wave.reduce((a, v) => a + (v - 128) ** 2, 0) / wave.length))
          if (all.length % 2) { setSecs(s); setLevels(l => [...l.slice(1 - BARS), Math.min(1, (Math.max(...all.slice(-2)) / 30) ** .7)]) }
          if (s >= MAX_SECS && r.state === 'recording') r.stop()
        }, 40)
      } catch (e: any) {
        release()
        if (!left) say.current.onClose(e?.name === 'NotAllowedError' ? 'Allow the microphone for this site, then try again.' : 'The microphone could not be opened.')
      }
    })()
    return () => { left = true; if (rec.current?.state === 'recording') rec.current.stop(); release() }
  }, [])

  const send = () => {
    if (clip.current) { finish(); return }
    if (rec.current?.state === 'recording') { sendWhenReady.current = true; rec.current.stop() }
  }

  return (
    <div className={css.rec} role="group" aria-label="Voice message">
      <button type="button" className={css.bin} onClick={() => onClose()} aria-label="Delete the recording" title="Delete"><Trash2 size={19} /></button>
      <i className={css.dot} data-on={state === 'on' || undefined} aria-hidden />
      <span className={css.time} role="timer">{clock(Math.min(secs, MAX_SECS))}</span>
      <span className="sr-only" role="status">{state === 'on' ? 'Recording' : state === 'done' ? 'The recording is ready' : 'Opening the microphone'}</span>
      <span className={css.wave} aria-hidden>{Array.from({ length: BARS }, (_, i) => <i key={i} style={{ '--l': levels[i - BARS + levels.length] ?? 0 } as CSSProperties} />)}</span>
      <button type="button" className={css.go} onClick={send} disabled={state === 'asking'} aria-label="Send the recording" title="Send">
        {state === 'asking' ? <Loader2 size={18} className="animate-spin" /> : <ArrowUp size={20} strokeWidth={2.4} />}
      </button>
    </div>
  )
}

const heard = new Map<string, string>()              // recordings already downloaded in this tab

/** `path` is a saved voice message, `url` one that is still on its way. */
export function VoiceNote({ path, url, secs, wave, mine, from }: { path?: string | null; url?: string | null; secs: number; wave?: string | null; mine?: boolean; from?: { name?: string | null; url?: string | null } }) {
  const [state, setState] = useState<'still' | 'loading' | 'playing' | 'failed' | 'unknown'>('still')
  const [at, setAt] = useState(0)
  const [speed, setSpeed] = useState(1)
  const audio = useRef<HTMLAudioElement | null>(null)
  const gone = useRef(false)
  useEffect(() => { gone.current = false; return () => { gone.current = true; audio.current?.pause() } }, [])

  const toggle = async () => {
    if (state === 'loading') return
    if (state === 'playing') { audio.current?.pause(); return }
    let a = audio.current
    if (!a) {
      a = audio.current = new Audio()
      let giveBack: (() => void) | null = null
      a.onplay = () => { if (current !== a) current?.pause(); current = a; giveBack?.(); giveBack = holdSounds(); setState('playing') }
      a.onpause = () => { giveBack?.(); giveBack = null; if (current === a) current = null; setState(a!.error ? 'unknown' : 'still') }
      a.ontimeupdate = () => setAt(a!.currentTime)
      a.onended = () => { a!.currentTime = 0; setAt(0) }
      a.load()                                       // inside the press itself: an iPhone allows the sound only then
    }
    setState('loading')
    try {
      if (!a.src) {
        let src = url || heard.get(path!)
        if (!src) {
          const { data, error } = await createClient().storage.from('voice').download(path!)
          if (error || !data) throw error
          heard.set(path!, src = URL.createObjectURL(data))
        }
        if (gone.current) return
        a.src = src
        if (at) a.currentTime = at
      }
      a.playbackRate = speed
      await a.play()
    } catch {
      a.pause()                                      // a file that cannot be opened still counts as playing until this
      if (!gone.current) setState(a.error ? 'unknown' : 'failed')
    }
  }
  // The line runs smoothly while the sound plays; the browser itself reports the time only four times a second.
  useEffect(() => {
    if (state !== 'playing') return
    let id = 0
    const tick = () => { if (audio.current) setAt(audio.current.currentTime); id = requestAnimationFrame(tick) }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [state])
  const seek = (to: number) => { setAt(to); if (audio.current?.src) audio.current.currentTime = to }
  const faster = () => { const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1; setSpeed(next); if (audio.current) audio.current.playbackRate = next }
  const bars = [...(wave && wave.length === WAVE ? wave : FLAT)], done = Math.min(1, at / secs) * WAVE

  return (
    <div className={css.note} dir="ltr" data-mine={mine || undefined} onDoubleClick={e => e.stopPropagation()}>
      {/* The sender's picture; while the message is heard its place holds the speed, as people know it from other chats. */}
      <span className={css.side}>
        {state === 'playing' || at > 0
          ? <button type="button" className={css.speed} onClick={faster} aria-label={`Speed ${speed}`}>{speed}×</button>
          : <span className={css.face}><Avatar name={from?.name} url={from?.url} size={38} /><i aria-hidden><Mic size={11} strokeWidth={2.6} /></i></span>}
      </span>
      <button type="button" className={css.play} onClick={() => void toggle()} aria-label={state === 'playing' ? 'Pause' : `Play the voice message, ${clock(secs)}`}>
        {state === 'loading' ? <Loader2 size={20} className="animate-spin" /> : state === 'playing' ? <Pause size={22} fill="currentColor" strokeWidth={0} /> : <Play size={22} fill="currentColor" strokeWidth={0} />}
      </button>
      <div className={css.track}>
        <div className={css.bars}>
          {bars.map((b, i) => <i key={i} aria-hidden data-on={i < done || undefined} style={{ '--h': parseInt(b, 16) / 15 } as CSSProperties} />)}
          <input type="range" min={0} max={secs} step={0.1} value={Math.min(at, secs)} onChange={e => seek(Number(e.target.value))} aria-label="Place in the voice message" />
        </div>
        <small>{state === 'failed' ? 'Could not play it. Press again.' : state === 'unknown' ? 'This device cannot play it.' : clock(at || secs)}</small>
      </div>
    </div>
  )
}
