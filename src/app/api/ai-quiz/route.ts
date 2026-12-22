// src/app/api/ai-quiz/route.ts
// ═══════════════════════════════════════════════════════════
// QUIZ GENERATOR (Google Gemini — structured JSON output)
// Generates ONE multiple-choice question at a time, grounded in the
// course's OWN uploaded materials (RAG). This is what ChatGPT cannot do:
// quiz a student on their actual lecture slides / notes.
// The API key never leaves the server.
// ═══════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server'
import { retrieveCourseContext, sampleCourse, asMaterial } from '@/lib/ai/retrieval'
import { cleanMcq } from '@/lib/ai/mcq'
import { askJson } from '@/lib/ai/claude'
import { createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const maxDuration = 30

const RATE_LIMIT = 40
const RATE_WINDOW_SECONDS = 60

type Difficulty = 'easy' | 'medium' | 'hard'

export async function POST(req: NextRequest) {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return NextResponse.json({ error: 'AI service is not configured.' }, { status: 503 })
  }

  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Please sign in to use the quiz.' }, { status: 401 })
  }

  const { data: rlOk } = await supabase.rpc('rate_limit_hit', {
    p_bucket: `quiz:${user.id}`, p_max: RATE_LIMIT, p_window: RATE_WINDOW_SECONDS,
  })
  if (rlOk === false) {
    return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 })
  }

  let body: {
    courseSlug?: string
    courseName?: string
    topic?: string
    difficulty?: Difficulty
    asked?: string[]
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request format.' }, { status: 400 })
  }

  const { courseSlug, courseName, topic } = body
  // Cap every attacker-controlled string that ends up in the Gemini systemInstruction, mirroring
  // the tutor route's guards — otherwise a signed-in user could push huge payloads through the
  // shared API key (cost/availability abuse). Reject over-limit input instead of truncating.
  if (courseSlug !== undefined && (typeof courseSlug !== 'string' || courseSlug.length > 64)) {
    return NextResponse.json({ error: 'Invalid course.' }, { status: 400 })
  }
  if (courseName !== undefined && (typeof courseName !== 'string' || courseName.length > 200)) {
    return NextResponse.json({ error: 'Invalid course name.' }, { status: 400 })
  }
  if (topic !== undefined && (typeof topic !== 'string' || topic.length > 200)) {
    return NextResponse.json({ error: 'Topic too long.' }, { status: 400 })
  }
  const difficulty: Difficulty = body.difficulty === 'easy' || body.difficulty === 'hard' ? body.difficulty : 'medium'
  // Titles of questions already asked this session — so we never repeat one. Cap count AND length.
  const asked = Array.isArray(body.asked)
    ? body.asked.slice(-15).filter(s => typeof s === 'string' && s.length <= 300)
    : []

  // Bias broad quizzes toward what the student keeps getting wrong (mastery profile).
  const drill = topic?.trim() || ''
  const { data: weakData } = drill
    ? { data: null }
    : await supabase.rpc('ai_weak_topics', { p_course: courseSlug, p_limit: 5 })
  const weakTopics = Array.isArray(weakData)
    ? (weakData as Array<{ topic: string }>).map(w => w.topic).filter(Boolean).map(t => t.slice(0, 120)).slice(0, 6)
    : []

  // Which part of the course should this question come from?
  //  • a chosen topic → the passages about it
  //  • broad quiz → about half the questions drill a weak topic; the rest come from a random place in
  //    the course, so a session covers all of it instead of the same few passages every time.
  const weakPick = !drill && weakTopics.length && Math.random() < 0.5
    ? weakTopics[Math.floor(Math.random() * weakTopics.length)] : ''
  let target = drill || weakPick
  let ragContext = target ? (await retrieveCourseContext(courseSlug, target)).context : ''
  // Nothing found: a chosen topic is still respected (general knowledge, and labelled so); a weak
  // topic we picked ourselves is dropped for a normal question from the course.
  if (!ragContext && !drill) target = ''
  if (!target) ragContext = asMaterial(await sampleCourse(courseSlug, { passages: 2, run: 3 }))

  const grounding = ragContext
    ? `Base the question STRICTLY on these course materials. The correct answer must be supported by them.\n\n--- COURSE MATERIALS ---\n${ragContext}`
    : `No uploaded materials were found, so use standard, correct knowledge for this course. Keep it accurate.`

  const avoid = asked.length
    ? `\n\nDo NOT repeat any of these already-asked questions:\n${asked.map(a => `- ${a}`).join('\n')}`
    : ''

  const systemInstruction = [
    `You are an exam-setter for "${courseName || courseSlug || 'this university course'}" at Alamein International University.`,
    `Write ONE ${difficulty} multiple-choice question that tests real understanding (not trivia).`,
    target
      ? `Focus on this topic: "${target}".`
      : `Pick one important idea from the materials below. Skip cover pages, tables of contents and study tips.`,
    `Rules:`,
    `- Exactly 4 options. Exactly one is correct. The 3 distractors must be plausible common mistakes.`,
    `- "correctIndex" is the 0-based index of the correct option.`,
    `- "explanation" explains why the correct answer is right AND why the tempting wrong ones are wrong. 2-4 sentences.`,
    `- Never refer to an option by its letter or position (the options get shuffled); quote its text instead.`,
    `- Work the answer out first, then write the options, and make sure correctIndex points at that answer.`,
    `- "topic" is a short 2-4 word label of what this question tests (used to track weak areas).`,
    `- Write in clear Egyptian Arabic if the concept is abstract, or English — but keep ALL technical terms, code, symbols, and formulas in English. Use LaTeX ($...$) for math.`,
    `- Never mention "the materials" or "the document" in the question or options.`,
    grounding,
    avoid,
  ].join('\n')

  const requestBody = {
    contents: [{ role: 'user', parts: [{ text: 'Generate the question now.' }] }],
    systemInstruction: { parts: [{ text: systemInstruction }] },
    generationConfig: {
      temperature: 0.9,
      // Headroom so the JSON (question + 4 options + explanation) is never truncated,
      // even with a little model "thinking" counting toward the output budget.
      maxOutputTokens: 4096,
      thinkingConfig: { thinkingBudget: 1024 },   // enough to check the answer; capped so it can't eat the JSON
      responseMimeType: 'application/json',
      // Gemini's REST API expects UPPER-CASE OpenAPI type names.
      responseSchema: {
        type: 'OBJECT',
        properties: {
          question: { type: 'STRING' },
          options: { type: 'ARRAY', items: { type: 'STRING' } },
          correctIndex: { type: 'INTEGER' },
          explanation: { type: 'STRING' },
          topic: { type: 'STRING' },
        },
        required: ['question', 'options', 'correctIndex', 'explanation', 'topic'],
      },
    },
  }

  try {
    const { raw, status } = await askJson(apiKey, requestBody, { timeoutMs: 27_000, effort: 'low' })

    if (status !== 200) {
      const msg = status === 429
        ? 'The quiz generator is busy right now. Please try again in a moment.'
        : 'Could not generate a question right now. Please try again.'
      return NextResponse.json({ error: msg }, { status: 502 })
    }

    if (!raw) {
      return NextResponse.json({ error: 'Empty response. Please try again.' }, { status: 502 })
    }

    let q: any
    try { q = JSON.parse(raw) } catch {
      return NextResponse.json({ error: 'Malformed question. Please try again.' }, { status: 502 })
    }

    // Validate the shape before trusting it on the client.
    const clean = cleanMcq(q, target || 'General')
    if (!clean) {
      return NextResponse.json({ error: 'Could not build a valid question. Please try again.' }, { status: 502 })
    }

    // NOTE: correctIndex + explanation are intentionally returned up-front. This is a self-study
    // tool — scoring is client-side and never graded/persisted, so a student inspecting the
    // response only cheats themselves. If the quiz ever becomes graded, split into a question
    // endpoint + a separate answer-submission endpoint that keeps correctIndex server-side.
    return NextResponse.json({ ...clean, grounded: Boolean(ragContext) })
  } catch {
    return NextResponse.json({ error: 'Connection error. Please try again.' }, { status: 500 })
  }
}
