# My subtitles: a private Stremio add-on

Finds Polish and English subtitles on OpenSubtitles.com, cleans and converts them to SRT, and fixes the timing. Runs only on this computer. Needs Node 26, no packages.

1. Copy `.env.example` to `.env` and put your own OpenSubtitles API key in it. Never commit or share `.env`.
2. `npm start`, and keep it running while you watch.
3. In Stremio, add this add-on address: `http://127.0.0.1:7010/manifest.json`

`npm test` runs the tests. They use no downloads.

## On Windows, always running
Unzip, then double-click `windows\Install.cmd`. It installs into `my-subtitles` in the user's folder, asks for the key, downloads Node (checked against its official checksum), and starts hidden at every sign-in. No admin rights or WSL needed. Run it again to update. `windows\Uninstall.cmd` removes everything. Problems are written to `log.txt` in that folder.

## Good to know
- Searching is free. Each chosen file is downloaded once and kept in `cache/`. `DAILY_LIMIT` (20) is our own cap.
- "Synced" copies the timing from an English file that fits the video, so it can use two downloads. If no English file is a sure match, there are up to three: find the English one (EN1, EN2, EN3) that fits, then choose the Polish "Sync" with the same number. "(B)" is a second Polish file.
- If the sync is not good enough, the original timing is shown with a short message.

## Files
- `server.mjs`: the add-on, and how subtitles are chosen
- `opensubtitles.mjs`: search, download, cache, daily cap
- `formats.mjs`: reads MicroDVD, MPL2, TMPlayer, SRT, VTT and ASS, and old Polish encodings; writes SRT
- `sync.mjs`: fixes a delay, a wrong video speed, or another cut of the film