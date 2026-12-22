// src/lib/ai/history.ts
// ───────────────────────────────────────────────────────────
// Validates + trims the chat history the browser sends to the tutor routes.
// A student's own message over the limit is rejected. A long earlier ANSWER is shortened instead:
// the tutor can write more than 4000 characters, and rejecting that made every message after a
// long answer fail with "Message too long" until the chat was cleared.
// ───────────────────────────────────────────────────────────
export interface Turn { role: 'user' | 'assistant'; content: string }
export const MAX_MESSAGE = 4000

export function cleanHistory(messages: unknown): { turns: Turn[] } | { error: string } {
  if (!Array.isArray(messages) || messages.length === 0) return { error: 'No messages provided.' }
  if (messages.length > 30) return { error: 'Conversation too long.' }
  const turns: Turn[] = []
  for (const m of messages as any[]) {
    if (!m || typeof m.content !== 'string') return { error: 'Invalid message.' }
    const role: Turn['role'] = m.role === 'assistant' ? 'assistant' : 'user'
    if (role === 'user' && m.content.length > MAX_MESSAGE) return { error: `Message too long (max ${MAX_MESSAGE} characters).` }
    const content = m.content.length > MAX_MESSAGE ? m.content.slice(0, MAX_MESSAGE) + '\n…' : m.content
    if (role === 'assistant' && !content.trim()) continue
    turns.push({ role, content: content.trim() ? content : '(image attached)' })
  }
  // Both model APIs expect the conversation to open with the student.
  while (turns.length && turns[0].role !== 'user') turns.shift()
  if (!turns.length || turns[turns.length - 1].role !== 'user') return { error: 'No question provided.' }
  return { turns }
}
