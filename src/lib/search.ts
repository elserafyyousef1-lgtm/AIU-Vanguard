// src/lib/search.ts — find a name the way people type it: احمد finds أحمد, فاطمه finds فاطمة, "ahmed ali" finds Ahmed Mohamed Ali.
const fold = (s: string) => s.toLowerCase().normalize('NFKD')
  .replace(/[\u0300-\u036f\u0640\u064b-\u0655\u0670]/g, '')
  .replace(/\u0671/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')

export function nameMatches(name: string | null | undefined, typed: string): boolean {
  const n = fold(name || '')
  return fold(typed).split(/\s+/).every(w => n.includes(w))
}
