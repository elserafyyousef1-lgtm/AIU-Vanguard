// src/lib/ai/mcq.ts
// ───────────────────────────────────────────────────────────
// Shared checks for model-written multiple-choice questions (quiz + exam).
// ───────────────────────────────────────────────────────────
export interface Mcq { question: string; options: string[]; correctIndex: number; explanation: string; topic: string }

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
// Text that names an option by position ("Option B", "الاختيار الأول", "all of the above") breaks if we reorder.
const POSITIONAL = /\b(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\s+(?:option|choice|answer)|(?:الاختيار|الإجابة|الاجابة|الخيار|الصحيحة هي|الصح هي)\s*\(?(?:[أاإبجد])(?![\u0621-\u064A])|\b(?:options?|choices?|answers?)\s*\(?[A-D1-4]\b|\b[A-D]\s+(?:and|or)\s+[A-D]\b|(?:above|below)\b|(?:الاختيار|الإجابة|الاجابة|الخيار)\s*(?:رقم\s*)?(?:[A-D1-4١-٤]|ال?أول|ال?اول|ال?ثاني|ال?تاني|ال?ثالث|ال?تالت|ال?رابع|ال?أخير)|(?:كل|جميع)\s+(?:ما سبق|اللي فات)/i

// Returns a clean question, or null when it can't be trusted (wrong shape, duplicate options).
export function cleanMcq(q: any, fallbackTopic = 'General', rnd: () => number = Math.random): Mcq | null {
  if (!q || typeof q.question !== 'string' || !q.question.trim() || typeof q.explanation !== 'string') return null
  if (!Array.isArray(q.options) || q.options.length !== 4 || q.options.some((o: any) => typeof o !== 'string' || !o.trim())) return null
  if (new Set(q.options.map(norm)).size !== 4) return null
  if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) return null
  const topic = typeof q.topic === 'string' && q.topic.trim() ? q.topic.trim() : fallbackTopic

  // Models put the right answer in the same slot far too often, so shuffle unless the text refers to positions.
  let options: string[] = q.options, correctIndex: number = q.correctIndex
  if (!POSITIONAL.test([q.question, q.explanation, ...q.options].join('\n'))) {
    const order = [0, 1, 2, 3]
    for (let i = 3; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
    options = order.map((i) => q.options[i])
    correctIndex = order.indexOf(q.correctIndex)
  }
  return { question: q.question, options, correctIndex, explanation: q.explanation, topic }
}
