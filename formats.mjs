// Reads the subtitle formats that are common for Polish files and writes SRT in UTF-8.
// A subtitle is a list of { start, end, text }, with times in seconds.
import { gunzipSync } from 'node:zlib'

const DEFAULT_FPS = 23.976

export function decode(bytes, lang) {
  let b = Buffer.from(bytes)
  if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch {}
  if (lang !== 'pl') return new TextDecoder('windows-1252').decode(b)
  // Two old Polish encodings differ only in a few letters: count which ones are used
  const count = codes => b.reduce((n, x) => n + codes.includes(x), 0)
  const windows = count([0xb9, 0x9c, 0x9f, 0xa5, 0x8c, 0x8f]), iso = count([0xb1, 0xb6, 0xbc, 0xa1, 0xa6, 0xac])
  return new TextDecoder(iso > windows ? 'iso-8859-2' : 'windows-1250').decode(b)
}

const seconds = t => Math.round(t.trim().replace(',', '.').split(':').reduce((s, x) => s * 60 + Number(x), 0) * 1000) / 1000
// "|" is a new line, and "/" at its start means italics
const lines = text => text.split('|').map(l => l.trim()).map(l => l.startsWith('/') ? `<i>${l.slice(1).trim()}</i>` : l).join('\n')
const microdvdLines = text => text.split('|').map(l => {
  const italic = /\{y:[^}]*i[^}]*\}/i.test(l), clean = l.replace(/\{[^}]*\}/g, '').trim()
  return (italic || clean.startsWith('/')) && clean ? `<i>${clean.replace(/^\//, '').trim()}</i>` : clean
}).join('\n')
// Files that OpenSubtitles turned into SRT can still have MicroDVD codes in the text
const oldCodes = text => text.split('\n').map(l => /\{[ycfsop]:[^}]*\}/i.test(l) ? microdvdLines(l) : l).join('\n')
const matches = (text, re) => [...text.matchAll(re)]

const FORMATS = {
  microdvd: { re: /^\{(\d+)\}\{(\d*)\}(.*)$/gm, read(m, fps) {
    // The first line may only give the video speed, e.g. {1}{1}23.976
    const own = Number(m[0]?.[3].trim().replace(',', '.'))
    const speed = own > 10 && own < 130 ? own : fps || DEFAULT_FPS
    return m.slice(speed === own ? 1 : 0).map(x => ({ start: x[1] / speed, end: x[2] ? x[2] / speed : null, text: microdvdLines(x[3]) }))
  } },
  mpl2: { re: /^\[(\d+)\]\[(\d*)\](.*)$/gm, read: m => m.map(x => ({ start: x[1] / 10, end: x[2] ? x[2] / 10 : null, text: lines(x[3]) })) },
  srt: { re: /(\d+:\d\d:\d\d[,.]\d+)[ \t]*-->[ \t]*(\d+:\d\d:\d\d[,.]\d+)[^\n]*\n([\s\S]*?)(?=\n[ \t]*\n|\n\d+[ \t]*\n\d+:\d\d:\d\d[,.]\d+[ \t]*-->|$(?![\s\S]))/g, read: m => m.map(x => ({ start: seconds(x[1]), end: seconds(x[2]), text: oldCodes(x[3].trim()) })) },
  vtt: { re: /((?:\d+:)?\d\d:\d\d\.\d+)[ \t]*-->[ \t]*((?:\d+:)?\d\d:\d\d\.\d+)[^\n]*\n([\s\S]*?)(?=\n[ \t]*\n|$(?![\s\S]))/g, read: m => m.map(x => ({ start: seconds(x[1]), end: seconds(x[2]), text: oldCodes(x[3].trim()) })) },
  ass: { re: /^Dialogue:[^,]*,([^,]*),([^,]*),(?:[^,]*,){6}(.*)$/gm, read: m => m.map(x => ({ start: seconds(x[1]), end: seconds(x[2]), text: x[3].replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').trim() })) },
  tmplayer: { re: /^(\d+:\d\d:\d\d)(?:,\d)?[:=](.*)$/gm, read: m => m.map(x => ({ start: seconds(x[1]), end: null, text: lines(x[2]) })) },
}

export function parse(text, fps) {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  let best = { format: null, found: [] }
  for (const [format, { re }] of Object.entries(FORMATS)) {
    const found = matches(src, re)
    if (found.length > best.found.length) best = { format, found }
  }
  if (!best.format) throw new Error('This is not a subtitle format that I know')
  const cues = FORMATS[best.format].read(best.found, fps).filter(c => c.text && Number.isFinite(c.start)).sort((a, b) => a.start - b.start)
  // Some formats give no end time: show the text long enough to read it, but not over the next one
  cues.forEach((c, i) => {
    if (!(c.end > c.start)) c.end = c.start + Math.min(7, Math.max(1.5, c.text.length * 0.07))
    const next = cues[i + 1]?.start
    if (next > c.start && c.end > next) c.end = Math.max(c.start + 0.1, next - 0.04)
  })
  return { format: best.format, cues }
}

// What must be true for a player to show the file correctly
export function problems(cues) {
  const out = []
  if (cues.length < 20) out.push(`only ${cues.length} lines`)
  if (cues.some(c => !(c.start >= 0 && c.end > c.start))) out.push('wrong times')
  if (cues.at(-1)?.end > 6 * 3600) out.push('longer than 6 hours')
  if (cues.filter(c => c.text.includes('\uFFFD')).length > 2) out.push('broken letters')
  return out
}

const stamp = s => {
  const ms = Math.max(0, Math.round(s * 1000)), two = n => String(n).padStart(2, '0')
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`
}
export const toSrt = cues => cues.filter(c => c.end > 0).map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n')
