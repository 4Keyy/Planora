import { fold, type PaletteTask } from "./search"

// The category editor shares task rows, dates and highlighting with the
// palette, but only the search dialog needs to match and rank a query.

/**
 * Map a successful match back to whole source letters, including their marks.
 * Most labels need no mapping. Only walk changed labels after scoring.
 */
function sourceIndices(text: string, folded: string, indices: number[]): number[] {
  if (text === folded || (text.length === folded.length && !/\p{M}/u.test(text))) return indices
  const result: number[] = []
  let offset = 0
  let next = 0
  for (const part of text.matchAll(/\P{M}\p{M}*/gu)) {
    offset += fold(part[0]).length
    if (indices[next] >= offset) continue
    for (let i = 0; i < part[0].length; i++) result.push(part.index + i)
    while (next < indices.length && indices[next] < offset) next++
    if (next === indices.length) break
  }
  return result
}

const isBoundary = (ch: string | undefined) => ch === undefined || /[\s\-_/.,:;()[\]"'«»#@]/.test(ch)

// ─── Fuzzy matching ─────────────────────────────────────────────────────────

export interface Match {
  /** Lower is better. */
  score: number
  /** Positions in the original text that matched, ascending. */
  indices: number[]
}

/**
 * Where `needle` occurs in `haystack`, preferring an occurrence at the start of a
 * word: "fl" should land on "FLights", not on the "fl" inside "conflict".
 */
function findRun(haystack: string, needle: string): number {
  let first = -1
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    if (isBoundary(haystack[at - 1])) return at
    if (first === -1) first = at
  }
  return first
}

/**
 * Matches `needle` inside `haystack`, case- and accent-insensitively.
 *
 * A contiguous run wins outright, and one starting a word wins over one inside a
 * word. Failing that, the needle may be a subsequence — "bfl" finds "Book the
 * FLights" — scored by how scattered it is, so a short query still lands on the
 * obvious task first. Returns null when the letters are not there in order.
 */
export function fuzzyMatch(haystack: string, needle: string): Match | null {
  return matchFolded(haystack, fold(haystack), fold(needle))
}

function matchFolded(haystack: string, h: string, n: string): Match | null {
  if (!n) return { score: 0, indices: [] }

  const run = findRun(h, n)
  if (run !== -1) {
    const indices = Array.from({ length: n.length }, (_, i) => run + i)
    return { score: (isBoundary(h[run - 1]) ? 0 : 6) + run * 0.05, indices: sourceIndices(haystack, h, indices) }
  }

  let score = 20
  let from = 0
  let last = -2
  const indices: number[] = []
  for (const ch of n) {
    const found = h.indexOf(ch, from)
    if (found === -1) return null
    const adjacent = found === last + 1
    if (!adjacent) score += 8
    if (!adjacent && !isBoundary(h[found - 1])) score += 4
    score += (found - from) * 0.5
    // for…of yields a code point. String indices and slice boundaries use UTF-16 units.
    from = found + ch.length
    for (let i = found; i < from; i++) indices.push(i)
    last = from - 1
  }
  return { score, indices: sourceIndices(haystack, h, indices) }
}

// Key by the current row, never by id: different viewers can have the same
// task with different metadata. Discard the cached spelling when the row dies.
const foldedLabels = new WeakMap<object, { text: string; folded: string }>()

function foldedLabel(row: object, text: string): string {
  const cached = foldedLabels.get(row)
  if (cached?.text === text) return cached.folded
  const folded = fold(text)
  foldedLabels.set(row, { text, folded })
  return folded
}

/** Prepare each word once per query. Only the displayed label contributes highlights. */
export function createMatcher(tokens: string[]) {
  const words = tokens.map(fold)
  const emailWords = tokens.map(word => word.toLowerCase())
  return {
    task: (task: PaletteTask) => matchWords(task.title, foldedLabel(task, task.title), words, task),
    name: (row: { name: string }) => matchWords(row.name, foldedLabel(row, row.name), words),
    email(email: string) {
      // Email lookup ignores case but keeps accents.
      const lower = email.toLowerCase()
      return emailWords.every(word => lower.includes(word))
    },
    command(label: string, hint?: string) {
      const byLabel = matchWords(label, fold(label), words)
      if (byLabel) return byLabel
      // Only whole fragments may match a hint, never scattered letters.
      const text = fold(`${label} ${hint ?? ""}`)
      return words.every(word => text.includes(word)) ? { score: 25, indices: [] } : null
    },
  }
}

/**
 * Every word must match. A contiguous title match wins over a plain keyword
 * substring, which wins over scattered title letters. Never accept scattered
 * letters in a task description: a long paragraph matches almost anything.
 */
function matchWords(label: string, folded: string, words: string[], task?: PaletteTask): Match | null {
  let score = task?.completed ? 15 : 0
  const indices: number[] = []
  for (const word of words) {
    const match = matchFolded(label, folded, word)
    if (task && (!match || match.score >= 20) && task.keywords.includes(word)) {
      score += 25
      continue
    }
    if (!match) return null
    score += match.score
    indices.push(...match.indices)
  }
  return { score, indices }
}
