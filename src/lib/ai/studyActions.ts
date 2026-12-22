// src/lib/ai/studyActions.ts
// One-tap follow-ups under an answer. Shared with ragQuery, which must know these say nothing about
// the topic themselves (so the search uses the question before them).
export const STUDY_ACTIONS: { label: string; prompt: string }[] = [
  { label: '🔁 Simpler', prompt: 'اشرح اللي فات ده تاني بطريقة أبسط خطوة بخطوة. / Explain that again, more simply, step by step.' },
  { label: '📝 Example', prompt: 'اديني مثال محلول بالكامل على النقطة دي بكل الخطوات. / Give me one fully worked example on this, showing every step.' },
  { label: '🎯 Quiz me', prompt: 'اسألني سؤال واحد بأسلوب الامتحان على الموضوع ده، واستنى إجابتي قبل ما تكشف الحل. / Ask me ONE exam-style question on this topic and wait for my answer before revealing the solution.' },
  { label: '⚠️ Exam trap', prompt: 'إيه أكتر غلطة أو فخ بيقع فيه الطلبة في الموضوع ده في الامتحان وإزاي أتجنبه؟ / What is the most common mistake or exam trap on this topic, and how do I avoid it?' },
  { label: '📅 Study plan', prompt: '' },   // opens the Plan tab
]
