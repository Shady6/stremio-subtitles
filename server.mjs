// A private Stremio add-on, only for this computer. Start: npm start
// Install in Stremio: http://127.0.0.1:7010/manifest.json
import http from 'node:http'
import { decode, parse, problems, toSrt } from './formats.mjs'
import { Subtitles } from './opensubtitles.mjs'
import { sync } from './sync.mjs'

const PORT = Number(process.env.PORT) || 7010, BASE = `http://127.0.0.1:${PORT}`
// When Stremio already has Polish subtitles, ours get a language name of their own. Then the player
// does not start one of ours by itself, and nothing is downloaded until someone chooses it.
const EXTRA = 'Polski (dodatkowe)'
const manifest = {
  id: 'local.subtitles.converter', version: '0.2.0', name: 'Polskie napisy', description: 'Polskie napisy z OpenSubtitles, dopasowane do filmu. Działa tylko na tym komputerze.',
  resources: ['subtitles'], types: ['movie', 'series'], idPrefixes: ['tt'], catalogs: [],
}

export function readVideo(id, extra = '') {
  const [imdb, season, episode] = id.split(':'), x = new URLSearchParams(extra)
  return { imdb, season, episode, hash: x.get('videoHash') || null, name: x.get('filename') || '' }
}

// How much of the release name is the same as the video's file name, from 0 to 1
const parts = s => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1))
export function similar(a, b) {
  const x = parts(a), y = parts(b)
  return x.size && y.size ? [...x].filter(w => y.has(w)).length / Math.min(x.size, y.size) : 0
}

export function choose(list, video, { inStremio = [], isSaved = () => false } = {}) {
  const rank = s => (s.fits ? 100 : 0) + similar(s.release, video.name) * 10 + Math.log10(1 + s.downloads) - (s.machine ? 20 : 0)
  const of = lang => list.filter(s => s.lang === lang).sort((a, b) => rank(b) - rank(a))
  const polish = of('pl').slice(0, 6), english = of('en')
  const file = s => `file/${s.id}.srt`, synced = (s, guide) => `synced/${s.id}/${guide.id}.srt`
  const unique = urls => [...new Set(urls.filter(Boolean))]
  // A file that surely fits this video gives its timing to the others
  const sure = english.find(s => s.fits) ?? polish.find(s => s.fits) ?? english.find(s => video.name && similar(s.release, video.name) >= 0.75)
  const [first, second] = polish
  const best = s => s && (s.fits || !sure ? file(s) : synced(s, sure))
  // At most three choices, because a long list only confuses people. With no sure match, the first two
  // follow the timing of two different English files, and the last one is the untouched original.
  const forPolish = !first ? [] : unique([...(sure ? [best(first), best(second)] : english.slice(0, 2).map(g => synced(first, g))), file(first), ...polish.map(file)]).slice(0, 3)
  const forEnglish = inStremio.includes('eng') ? [] : english.slice(0, 2).map(file)
  const saved = url => url.match(/\d+/g).every(isSaved) // every file it needs, so choosing it costs no download
  const entries = (urls, lang) => urls.sort((a, b) => saved(b) - saved(a)).map((url, i) => ({ id: url, url: `${BASE}/${url}`, lang, label: i ? `${i + 1}. Inna wersja` : '1. Najlepsze' }))
  return [...entries(forPolish, inStremio.includes('pol') ? EXTRA : 'pol'), ...entries(forEnglish, 'eng')]
}
export function createServer(subtitles) {
  const known = new Map() // language and video speed of the files we have listed
  const load = async id => {
    const info = known.get(Number(id)) ?? {}
    const { format, cues } = parse(decode(await subtitles.download(id), info.lang ?? 'pl'), info.fps)
    const wrong = problems(cues)
    console.log(`File ${id}: ${format}, ${cues.length} lines${wrong.length ? `, please check: ${wrong.join(', ')}` : ', OK'}`)
    return cues
  }
  async function answer(url) {
    if (url === '/manifest.json') return manifest
    const list = url.match(/^\/subtitles\/(?:movie|series)\/(tt\d+(?::\d+:\d+)?)(?:\/(.*))?\.json$/)
    if (list) {
      const video = readVideo(list[1], list[2])
      const [found, inStremio] = await Promise.all([subtitles.search(video, ['pl', 'en']), subtitles.inStremio(video)])
      for (const s of found) known.set(Number(s.id), s)
      const chosen = choose(found, video, { inStremio, isSaved: id => subtitles.isSaved(id) })
      console.log(`${video.imdb}: ${found.filter(s => s.lang === 'pl').length} Polish, ${found.filter(s => s.lang === 'en').length} English found for "${video.name || 'no file name'}"`)
      for (const x of chosen) console.log(`  ${x.lang} ${x.label}: ${x.id} ${known.get(Number(x.id.match(/\d+/)[0]))?.release}`)
      return { subtitles: chosen }
    }
    const file = url.match(/^\/file\/(\d+)\.srt$/)
    if (file) return toSrt(await load(file[1]))
    const synced = url.match(/^\/synced\/(\d+)\/(\d+)\.srt$/)
    if (synced) {
      const cues = await load(synced[1]), result = sync(cues, await load(synced[2]))
      console.log(`Sync: speed ×${result.speed.toFixed(4)}, shift ${result.shift.toFixed(1)} s, ${result.cuts} cuts, ${Math.round(result.matched * 100)}% matched${result.good ? '' : ': not good enough'}`)
      return toSrt(result.good ? result.cues : [{ start: 0.5, end: 6, text: 'Nie udało się dopasować tych napisów.\nWybierz inną wersję z listy.' }, ...cues.filter(c => c.start > 6)])
    }
    return null
  }
  return http.createServer(async (req, res) => {
    const send = (status, body, type) => { res.writeHead(status, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' }); res.end(body) }
    try {
      // Only answer to our own address, so that a website cannot reach the add-on under another name
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return send(403, 'No', 'text/plain')
      const url = decodeURIComponent(req.url.split('?')[0])
      const body = await answer(url)
      if (body === null) send(404, 'Not found', 'text/plain')
      else if (typeof body === 'string') send(200, body, 'application/x-subrip; charset=utf-8')
      else send(200, JSON.stringify(body), 'application/json; charset=utf-8')
    } catch (e) {
      console.error('Problem:', e.message)
      if (req.url.startsWith('/subtitles/')) send(200, '{"subtitles":[]}', 'application/json')
      else send(502, 'Problem', 'text/plain')
    }
  })
}

if (import.meta.main) {
  const subtitles = new Subtitles({ key: process.env.OPENSUBTITLES_KEY?.trim(), limit: Number(process.env.DAILY_LIMIT) || 20 })
  createServer(subtitles).listen(PORT, '127.0.0.1', () => {
    console.log(`Add-on ready. In Stremio, install: ${BASE}/manifest.json`)
    if (!subtitles.key) console.log('OPENSUBTITLES_KEY is missing: put it in the .env file and start again.')
  })
}
