// src/lib/ai/ragQuery.ts
// ───────────────────────────────────────────────────────────
// Pure helpers that decide WHAT to look up in the course materials.
// No I/O here, so each rule can be tested on its own.
// ───────────────────────────────────────────────────────────

import { STUDY_ACTIONS } from './studyActions'

export interface ChatTurn { role: string; content: string }

// "Explain that again", "give me an example on this", "ليه؟" — the message only means something
// next to the question before it. Searching the materials for those words alone returns random
// pages, which the tutor then cites as if they were the source.
const FOLLOW_UP = new RegExp([
  'اللي فات', 'النقطة دي', 'الموضوع ده', 'الكلام ده', 'الحل ده', 'الخطوة دي', 'السؤال ده',
  'اشرح(?:ها|ه|هالي|هولي|لي)?\\s*(?:ده|دي)?\\s*(?:تاني|أبسط|ابسط|أكتر|اكتر)', 'مش فاهم(?:ها|ه)?\\s*[.؟?!]*$', '^كمّ?ل(?=\\s|$)',
  '\\b(?:explain|say)\\s+(?:that|this|it)\\b', '\\bon th(?:is|at)(?: topic| point)?\\s*(?:[,.?!]|$|and\\b)', '\\b(?:simpler|more simply)\\b',
  '^\\s*(?:why|how|continue|go on|more)\\s*[?؟.!]*\\s*$', '^\\s*(?:ليه|ازاي|إزاي|يعني ايه|يعني إيه)\\s*[?؟.!]*\\s*$',
].join('|'), 'i')

const ACTIONS = new Set(STUDY_ACTIONS.map((a) => a.prompt).filter(Boolean))

// "حل السؤال ده: <a whole new problem>" contains a follow-up phrase but brings its own content.
// Long messages, and anything pasted after a colon or a new line, speak for themselves.
const SHORT = 60
const bringsContent = (t: string) => t.length > SHORT || /[:：\n]\s*\S.{7,}/.test(t)

export const isFollowUp = (text: string) => {
  const t = text.trim()
  return ACTIONS.has(t) || (FOLLOW_UP.test(t) && !bringsContent(t))
}

// The text to embed for this turn: the latest message, or — for a follow-up — the question it
// refers to (plus the follow-up itself, unless it is a one-tap button that adds no meaning).
export function retrievalQuery(messages: ChatTurn[]): string {
  const users = messages.filter((m) => m.role === 'user').map((m) => m.content.trim()).filter(Boolean)
  const last = users[users.length - 1] || ''
  if (!last || !isFollowUp(last)) return last
  for (let i = users.length - 2; i >= 0; i--) {
    if (!isFollowUp(users[i])) return ACTIONS.has(last) ? users[i] : `${users[i]}\n${last}`
  }
  return last
}

// Pick `want` positions spread across 0..total-1: one random position inside each equal slice.
// Every part of the course is represented, and two exams in a row don't read the same pages.
export function spreadPick(total: number, want: number, rnd: () => number = Math.random): number[] {
  if (total <= 0 || want <= 0) return []
  if (want >= total) return Array.from({ length: total }, (_, i) => i)
  const step = total / want
  return Array.from({ length: want }, (_, i) => {
    const lo = Math.floor(i * step), hi = Math.max(lo + 1, Math.floor((i + 1) * step))
    return lo + Math.floor(rnd() * (hi - lo))
  })
}
