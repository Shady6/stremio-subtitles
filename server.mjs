// A private Stremio add-on, only for this computer. Start: npm start
// Install in Stremio: http://127.0.0.1:7010/manifest.json
import http from 'node:http'
import { decode, parse, problems, toSrt } from './formats.mjs'
import { Subtitles } from './opensubtitles.mjs'
import { sync } from './sync.mjs'

const PORT = Number(process.env.PORT) || 7010, BASE = `http://127.0.0.1:${PORT}`
const STREMIO_LANG = { pl: 'pol', en: 'eng' }
const manifest = {
  id: 'local.subtitles.converter', version: '0.1.0', name: 'My subtitles', description: 'Polish and English subtitles, converted to SRT and synced. Runs only on this computer.',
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

export function choose(list, video) {
  const rank = s => (s.fits ? 100 : 0) + similar(s.release, video.name) * 10 + Math.log10(1 + s.downloads) - (s.machine ? 20 : 0)
  const of = lang => list.filter(s => s.lang === lang).sort((a, b) => rank(b) - rank(a))
  const polish = of('pl').slice(0, 6), english = of('en')
  // An English file that surely fits this video fixes the timing of a Polish one. When none is sure,
  // offer the best three: the viewer sees which English one fits, and picks the Polish one with that number.
  const sure = english.find(s => s.fits) ?? english.find(s => video.name && similar(s.release, video.name) >= 0.75)
  const entry = (s, url, note) => ({ id: url, url: `${BASE}/${url}`, lang: STREMIO_LANG[s.lang], label: [note, s.release, s.fps && `${s.fps} fps`].filter(Boolean).join(' · ') })
  const shown = [...new Set([sure, ...english].filter(Boolean))].slice(0, 3)
  const synced = (s, guide, note) => entry(s, `synced/${s.id}/${guide.id}.srt`, note)
  const out = polish.filter(s => s.fits).map(s => entry(s, `file/${s.id}.srt`, 'Fits this video'))
  const others = polish.filter(s => !s.fits)
  if (sure) out.push(...others.map(s => synced(s, sure, 'Synced')))
  else others.slice(0, 2).forEach((s, p) => shown.forEach((guide, g) => out.push(synced(s, guide, `Sync EN${g + 1}${p ? ' (B)' : ''}`))))
  out.push(...others.map(s => entry(s, `file/${s.id}.srt`, 'Original timing')))
  shown.forEach((s, g) => out.push(entry(s, `file/${s.id}.srt`, s.fits ? 'Fits this video' : `EN${g + 1}`)))
  return out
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
      const found = await subtitles.search(video, ['pl', 'en'])
      for (const s of found) known.set(Number(s.id), s)
      const chosen = choose(found, video)
      console.log(`${video.imdb}: ${found.filter(s => s.lang === 'pl').length} Polish, ${found.filter(s => s.lang === 'en').length} English found for "${video.name || 'no file name'}"`)
      return { subtitles: chosen }
    }
    const file = url.match(/^\/file\/(\d+)\.srt$/)
    if (file) return toSrt(await load(file[1]))
    const synced = url.match(/^\/synced\/(\d+)\/(\d+)\.srt$/)
    if (synced) {
      const cues = await load(synced[1]), result = sync(cues, await load(synced[2]))
      console.log(`Sync: speed ×${result.speed.toFixed(4)}, shift ${result.shift.toFixed(1)} s, ${result.cuts} cuts, ${Math.round(result.matched * 100)}% matched${result.good ? '' : ': not good enough'}`)
      return toSrt(result.good ? result.cues : [{ start: 0.5, end: 6, text: 'Auto-sync did not work for this file.\nThis is the original timing.' }, ...cues.filter(c => c.start > 6)])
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
