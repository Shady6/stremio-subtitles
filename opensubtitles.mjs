// The official OpenSubtitles.com API. Searching is free; downloads are limited per day, so every
// file is downloaded once, kept in ./cache, and counted against our own lower limit.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const API = 'https://api.opensubtitles.com/api/v1'
const AGENT = 'PrivateSubtitleHelper v0.1'
const DAY = 24 * 3600e3

export class Subtitles {
  constructor({ key, limit = 20, folder = 'cache', fetch = globalThis.fetch, now = Date.now }) {
    Object.assign(this, { key, limit, folder, fetch, now, waiting: new Map() })
    mkdirSync(folder, { recursive: true })
  }

  async request(url, options = {}) {
    if (!this.key) throw new Error('OPENSUBTITLES_KEY is missing in the .env file')
    const res = await this.fetch(API + url, { ...options, signal: AbortSignal.timeout(20e3), headers: { 'Api-Key': this.key, 'User-Agent': AGENT, Accept: 'application/json', 'Content-Type': 'application/json' } })
    if (!res.ok) throw new Error(`OpenSubtitles answered ${res.status}`)
    return res.json()
  }

  // video: { imdb, season, episode, hash }
  async search(video, languages) {
    const id = String(Number(video.imdb.replace(/\D/g, '')))
    const params = { languages: [...languages].sort().join(','), ...(video.season ? { parent_imdb_id: id, season_number: video.season, episode_number: video.episode } : { imdb_id: id }), ...(video.hash && { moviehash: video.hash }) }
    const query = Object.keys(params).sort().map(k => `${k}=${encodeURIComponent(String(params[k]).toLowerCase())}`).join('&')
    const file = path.join(this.folder, `search-${query.replace(/[^a-z0-9]+/gi, '-')}.json`)
    const saved = existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))
    if (saved && this.now() - saved.at < DAY) return saved.list
    const found = []
    for (let page = 1, pages = 1; page <= Math.min(pages, 3); page++) {
      const res = await this.request(`/subtitles?${query}${page > 1 ? `&page=${page}` : ''}`)
      pages = res.total_pages ?? 1
      found.push(...res.data ?? [])
    }
    const list = found.map(({ attributes: a }) => ({
      id: a.files?.[0]?.file_id, parts: a.files?.length ?? 0, lang: a.language?.toLowerCase(), release: a.release || a.files?.[0]?.file_name || '', fps: a.fps || null,
      fits: Boolean(a.moviehash_match), downloads: a.download_count ?? 0, machine: Boolean(a.ai_translated || a.machine_translated),
    })).filter(s => s.id && s.parts === 1) // a film split over two CDs would need two files
    writeFileSync(file, JSON.stringify({ at: this.now(), list }))
    return list
  }

  usedToday() {
    const file = path.join(this.folder, 'used.json')
    const used = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
    const day = new Date(this.now()).toISOString().slice(0, 10)
    return { file, day, count: used.day === day ? used.count : 0 }
  }

  isSaved(id) { return existsSync(path.join(this.folder, `file-${Number(id)}.bin`)) }

  // Languages that Stremio's own OpenSubtitles add-on already has for this video. Asking costs no download.
  async inStremio(video) {
    const id = video.season ? `series/${video.imdb}:${video.season}:${video.episode}` : `movie/${video.imdb}`
    const file = path.join(this.folder, `stremio-${id.replace(/[^a-z0-9]+/gi, '-')}.json`)
    const saved = existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))
    if (saved && this.now() - saved.at < DAY) return saved.langs
    try {
      const res = await this.fetch(`https://opensubtitles-v3.strem.io/subtitles/${id}.json`, { signal: AbortSignal.timeout(5e3) })
      const langs = [...new Set((await res.json()).subtitles.map(s => s.lang))]
      writeFileSync(file, JSON.stringify({ at: this.now(), langs }))
      return langs
    } catch { return [] } // not known: offer ours in the normal way
  }

  // The original file, exactly as it was uploaded
  download(id) {
    const file = path.join(this.folder, `file-${Number(id)}.bin`)
    if (existsSync(file)) return Promise.resolve(readFileSync(file))
    if (!this.waiting.has(id)) this.waiting.set(id, this.fetchFile(id, file).finally(() => this.waiting.delete(id)))
    return this.waiting.get(id)
  }

  async fetchFile(id, file) {
    const used = this.usedToday()
    if (used.count >= this.limit) throw new Error(`Our own limit of ${this.limit} downloads a day is reached`)
    writeFileSync(used.file, JSON.stringify({ day: used.day, count: used.count + 1 })) // counted first, so an error cannot repeat for free
    const { link, remaining } = await this.request('/download', { method: 'POST', body: JSON.stringify({ file_id: Number(id) }) })
    const res = await this.fetch(link, { signal: AbortSignal.timeout(30e3) })
    if (!res.ok) throw new Error(`The subtitle file answered ${res.status}`)
    const bytes = Buffer.from(await res.arrayBuffer())
    writeFileSync(file, bytes)
    console.log(`Downloaded ${id}. Today: ${used.count + 1} of our ${this.limit}; OpenSubtitles says ${remaining} left`)
    return bytes
  }
}
