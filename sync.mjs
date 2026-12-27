// Moves subtitles to the timing of another subtitle file that already fits the video.
// Words do not matter, so an English file can fix a Polish one: people speak at the same moments.
const STEP = 0.05, REACH = 300, MARGIN = 30 // seconds: grid, largest shift, room for long lines
const SIZE = Math.round((2 * (REACH + MARGIN)) / STEP) + 2
const BLOCK = 8 // lines that always move together
const CUT_COST = 12 // seconds of better overlap needed before the shift may change (another cut of the film)
const FILM = [23.976, 24, 25]
export const SPEEDS = [...new Set(FILM.flatMap(a => FILM.map(b => a / b)))].sort((a, b) => Math.abs(a - 1) - Math.abs(b - 1))

// How long the lines overlap with the reference, for every possible shift
function overlaps(cues, ref) {
  const curve = new Float64Array(SIZE), at = t => Math.round((t + REACH + MARGIN) / STEP)
  for (const c of cues) for (const r of ref) {
    if (r.start - c.end < -REACH - MARGIN + STEP) continue
    if (r.end - c.start > REACH + MARGIN - STEP) break
    curve[at(r.start - c.end)]++; curve[at(r.start - c.start)]--; curve[at(r.end - c.end)]--; curve[at(r.end - c.start)]++
  }
  for (let pass = 0; pass < 2; pass++) for (let i = 1; i < SIZE; i++) curve[i] += curve[i - 1]
  for (let i = 0; i < SIZE; i++) curve[i] *= STEP
  return curve
}
const peak = curve => { let best = 0; for (let i = 1; i < SIZE; i++) if (curve[i] > curve[best]) best = i; return best }
const length = cues => cues.reduce((s, c) => s + c.end - c.start, 0)
const shiftAt = i => i * STEP - REACH - MARGIN

export function sync(cues, reference) {
  const ref = [...reference].sort((a, b) => a.start - b.start)
  let best
  for (const speed of SPEEDS) {
    const scaled = cues.map(c => ({ ...c, start: c.start * speed, end: c.end * speed }))
    const curve = overlaps(scaled, ref), score = curve[peak(curve)]
    if (!best || score > best.score * 1.02) best = { speed, scaled, score } // prefer no speed change when it is a tie
  }
  // Best shift for each block, where changing the shift between blocks has a price
  const blocks = []
  for (let i = 0; i < best.scaled.length; i += BLOCK) blocks.push(best.scaled.slice(i, i + BLOCK))
  let total = new Float64Array(SIZE)
  const from = blocks.map(block => {
    const curve = overlaps(block, ref), top = peak(total), jump = total[top] - CUT_COST
    const next = new Float64Array(SIZE), came = new Int32Array(SIZE)
    for (let i = 0; i < SIZE; i++) {
      const stay = total[i] >= jump
      came[i] = stay ? i : top
      next[i] = curve[i] + (stay ? total[i] : jump)
    }
    total = next
    return came
  })
  let i = peak(total)
  const shifts = []
  for (let b = blocks.length - 1; b >= 0; b--) { shifts[b] = shiftAt(i); i = from[b][i] }
  const out = blocks.flatMap((block, b) => block.map(c => ({ ...c, start: c.start + shifts[b], end: c.end + shifts[b] }))).filter(c => c.end > 0)
  out.sort((a, b) => a.start - b.start)
  const cuts = shifts.filter((s, b) => b && Math.abs(s - shifts[b - 1]) > STEP).length
  const matched = peakValue(out, ref) / Math.max(1, Math.min(length(out), length(ref)))
  return { cues: out, speed: best.speed, shift: shifts[0] ?? 0, cuts, matched, good: matched >= 0.68 && cuts <= 8 }
}
const peakValue = (cues, ref) => overlaps(cues, ref)[Math.round((REACH + MARGIN) / STEP)]
