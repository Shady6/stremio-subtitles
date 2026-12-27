import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { decode, parse, problems, toSrt } from './formats.mjs'
import { Subtitles } from './opensubtitles.mjs'
import { choose, createServer, readVideo } from './server.mjs'
import { sync } from './sync.mjs'

// Repeatable "random" speech: lines of 1 to 4 seconds with pauses between them
function speech(seed, count = 900) {
  let x = seed, t = 40
  const random = () => (x = (x * 16807) % 2147483647) / 2147483647
  return Array.from({ length: count }, (_, i) => {
    t += 0.3 + random() ** 3 * 14
    const c = { start: t, end: t + 1 + random() * 3, text: `Line ${i}` }
    t = c.end
    return c
  })
}
// A translation: the same moments, but not exactly, and some lines are missing
const translated = cues => cues.filter((_, i) => i % 7).map((c, i) => ({ ...c, start: c.start + (i % 5) * 0.05, end: c.end - (i % 3) * 0.1 }))
const worst = (cues, right) => { const by = new Map(right.map(c => [c.text, c.start])); return cues.map(c => Math.abs(c.start - by.get(c.text))).sort((a, b) => a - b)[Math.floor(cues.length * 0.95)] }

test('MicroDVD uses the video speed, and its first line can set it', () => {
  assert.deepEqual(parse('{250}{500}Cześć|{y:i}Ala\n{750}{800}Tak', 25).cues, [{ start: 10, end: 20, text: 'Cześć\n<i>Ala</i>' }, { start: 30, end: 32, text: 'Tak' }])
  assert.equal(parse('{1}{1}25.000\n{250}{500}Cześć', 23.976).cues[0].start, 10)
})

test('other formats', () => {
  assert.deepEqual(parse('[100][200]/Tak|Nie').cues, [{ start: 10, end: 20, text: '<i>Tak</i>\nNie' }])
  assert.deepEqual(parse('00:00:10:Tak\n00:00:12:Nie, naprawdę').cues.map(c => c.start), [10, 12])
  assert.deepEqual(parse('1\r\n00:00:01,500 --> 00:00:02,000\r\nJeden\r\n\r\n2\r\n00:01:00,000 --> 00:01:01,000\r\nDwa\r\ntrzy\r\n').cues, [{ start: 1.5, end: 2, text: 'Jeden' }, { start: 60, end: 61, text: 'Dwa\ntrzy' }])
  assert.equal(parse('WEBVTT\n\n00:01.000 --> 00:02.000\nHi').cues[0].start, 1)
  assert.equal(parse('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\i1}Hi, you\\Nthere').cues[0].text, 'Hi, you\nthere')
  assert.equal(parse('1\n00:00:01,000 --> 00:00:02,000\n{Y:i}John?\nTak').cues[0].text, '<i>John?</i>\nTak')
  assert.throws(() => parse('<html>Sorry</html>'))
})

test('Polish letters from both old encodings', () => {
  assert.equal(decode(Buffer.from([0xb9, 0x9c, 0xb3]), 'pl'), 'ąśł')
  assert.equal(decode(Buffer.from([0xb1, 0xb6, 0xb3]), 'pl'), 'ąśł')
  assert.equal(decode(Buffer.from('ąśł'), 'pl'), 'ąśł')
})

test('SRT can be read back unchanged', () => {
  const cues = speech(1, 30).map(c => ({ ...c, start: Math.round(c.start * 1000) / 1000, end: Math.round(c.end * 1000) / 1000 }))
  assert.deepEqual(parse(toSrt(cues)).cues, cues)
  assert.deepEqual(problems(cues), [])
})

test('sync fixes a shift, a different speed and another cut', () => {
  const right = speech(7), polish = translated(right)
  const late = sync(polish.map(c => ({ ...c, start: c.start + 12, end: c.end + 12 })), right)
  const fast = sync(polish.map(c => ({ ...c, start: c.start * 23.976 / 25 - 3, end: c.end * 23.976 / 25 - 3 })), right)
  const cut = sync(polish.map((c, i) => i < 300 ? c : { ...c, start: c.start - 45, end: c.end - 45 }).filter((c, i) => i < 280 || i > 300), right)
  for (const [name, r] of Object.entries({ late, fast, cut })) assert.ok(r.good && worst(r.cues, right) < 0.5, `${name}: ${JSON.stringify({ ...r, cues: worst(r.cues, right) })}`)
  assert.equal(late.speed, 1)
  assert.equal(late.cuts, 0)
})

test('sync refuses a file from another film', () => {
  for (const seed of [11, 12, 13]) { const r = sync(speech(seed), speech(seed + 50)); assert.equal(r.good, false, `matched ${r.matched}, cuts ${r.cuts}`) }
})

const item = (id, language, x = {}) => ({ attributes: { language, release: `Film.${id}`, download_count: 5, fps: 25, files: [{ file_id: id }], ...x } })
function fake(files, search) {
  const calls = { search: 0, download: 0 }
  const fetch = async (url, options) => {
    if (url.includes('/subtitles?')) { calls.search++; return Response.json({ total_pages: 1, data: search }) }
    if (url.endsWith('/download')) { calls.download++; return Response.json({ link: `https://files.test/${JSON.parse(options.body).file_id}`, remaining: 90 }) }
    return new Response(files[url.split('/').at(-1)])
  }
  return { calls, make: limit => new Subtitles({ key: 'test', limit, fetch, folder: mkdtempSync(path.join(tmpdir(), 'subs-')) }) }
}

test('each file is downloaded once, and never more than our daily limit', async () => {
  const { calls, make } = fake({ 1: 'a', 2: 'b', 3: 'c' }, [])
  const subs = make(2)
  await Promise.all([subs.download(1), subs.download(1)])
  await subs.download(1)
  await subs.download(2)
  assert.equal(calls.download, 2)
  await assert.rejects(subs.download(3), /limit/)
  assert.equal(calls.download, 2)
})

test('the add-on: listing costs no download, and choosing a file gives a synced SRT', async () => {
  const right = speech(7, 300), old = translated(right).map(c => `{${Math.round((c.start + 9) * 25)}}{${Math.round((c.end + 9) * 25)}}Zażółć`).join('\n')
  const { calls, make } = fake({ 1: Buffer.from(old), 2: toSrt(right) }, [item(1, 'pl'), item(2, 'en', { moviehash_match: true })])
  const server = createServer(make(5)).listen(0, '127.0.0.1')
  await new Promise(r => server.once('listening', r))
  const get = async p => (await fetch(`http://127.0.0.1:${server.address().port}${p}`))
  try {
    assert.equal((await (await get('/manifest.json')).json()).resources[0], 'subtitles')
    const { subtitles } = await (await get('/subtitles/movie/tt0000001/videoHash=abc&filename=Film.2010.mkv.json')).json()
    assert.deepEqual(subtitles.map(s => [s.lang, s.id]), [['pol', 'synced/1/2.srt'], ['pol', 'file/1.srt'], ['eng', 'file/2.srt']])
    assert.equal(calls.download, 0)
    const { cues } = parse(await (await get(new URL(subtitles[0].url).pathname)).text())
    assert.equal(cues[0].text, 'Zażółć')
    assert.ok(Math.abs(cues[0].start - translated(right)[0].start) < 0.3)
    assert.equal(calls.download, 2)
  } finally { server.close() }
})

const ids = (list, video, x) => choose(list, readVideo('tt1', video), x).map(s => s.id)
const files = [[1, 'pl'], [2, 'pl'], [3, 'en'], [4, 'en'], [5, 'en']].map(([id, lang]) => ({ id, lang, release: 'x', downloads: 9 - id }))

test('never more than three Polish choices, with simple names', () => {
  assert.deepEqual(ids(files), ['synced/1/3.srt', 'synced/1/4.srt', 'file/1.srt', 'file/3.srt', 'file/4.srt'])
  assert.deepEqual(ids(files.map(s => s.id === 4 ? { ...s, fits: true } : s)).slice(0, 3), ['synced/1/4.srt', 'synced/2/4.srt', 'file/1.srt'])
  assert.deepEqual(ids(files.map(s => s.id === 2 ? { ...s, fits: true } : s)).slice(0, 3), ['file/2.srt', 'synced/1/2.srt', 'file/1.srt'])
  assert.deepEqual(ids(files.slice(0, 2)), ['file/1.srt', 'file/2.srt'])
  assert.deepEqual(ids(files.slice(2)), ['file/3.srt', 'file/4.srt'])
  assert.deepEqual(choose(files, readVideo('tt1')).slice(0, 3).map(s => s.label), ['1. Najlepsze', '2. Inna wersja', '3. Inna wersja'])
})

test('saved files come first, and nothing is offered twice when Stremio has it', async () => {
  assert.equal(ids(files, '', { isSaved: id => id === '1' })[0], 'file/1.srt')
  assert.deepEqual([...new Set(choose(files, readVideo('tt1'), { inStremio: ['pol', 'eng'] }).map(s => s.lang))], ['Polski (dodatkowe)'])
  const asked = [], subs = new Subtitles({ key: 'test', folder: mkdtempSync(path.join(tmpdir(), 'subs-')), fetch: async url => { asked.push(url); return Response.json({ subtitles: [{ lang: 'pol' }, { lang: 'pol' }] }) } })
  assert.deepEqual(await subs.inStremio(readVideo('tt5:1:2')), ['pol'])
  await subs.inStremio(readVideo('tt5:1:2'))
  assert.deepEqual(asked, ['https://opensubtitles-v3.strem.io/subtitles/series/tt5:1:2.json'])
})
test('video details from Stremio', () => {
  assert.deepEqual(readVideo('tt1:2:3', 'videoHash=ab&filename=A.mkv'), { imdb: 'tt1', season: '2', episode: '3', hash: 'ab', name: 'A.mkv' })
  assert.equal(choose([{ id: 1, lang: 'pl', release: 'x', downloads: 1 }], readVideo('tt1'))[0].label, '1. Najlepsze')
})
