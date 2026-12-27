# Polskie napisy: a small Stremio add-on

Finds Polish and English subtitles on OpenSubtitles.com, cleans and converts them to SRT, and fixes the timing. Runs only on this computer. Needs Node 26, no packages.

1. Copy `.env.example` to `.env` and put your own OpenSubtitles API key in it. Never commit or share `.env`.
2. `npm start`, and keep it running while you watch.
3. In Stremio, add this add-on address: `http://127.0.0.1:7010/manifest.json`

`npm test` runs the tests. They use no downloads.

## On Windows, always running
Unzip, then double-click `windows\Install.cmd`. It installs into `my-subtitles` in the user's folder, asks for the key, downloads Node (checked against its official checksum), and starts hidden at every sign-in. No admin rights or WSL needed. Run it again to update. `windows\Uninstall.cmd` removes everything. Problems are written to `log.txt` in that folder.

## Good to know
- Searching is free. Each chosen file is downloaded once and kept in `cache/`. `DAILY_LIMIT` (20) is our own cap.
- The list is short on purpose, and in Polish: "1. Najlepsze" (best), then at most two of "Inna wersja" (another version). Try them in order. What each one is, is written in the terminal or in `log.txt`.
- The timing comes from a file that fits the video, or from the two best English files, so one choice can use two downloads the first time. If the sync fails, the original timing is shown with a short message.
- Files already saved on this computer come first, and cost no download.
- When Stremio's own OpenSubtitles add-on already has Polish, ours are listed apart, as "Polski (dodatkowe)", so the player does not download one by itself. English is offered only when Stremio has none. Subtitles inside the video file cannot be seen by add-ons.

## Files
- `server.mjs`: the add-on, and how subtitles are chosen
- `opensubtitles.mjs`: search, download, cache, daily cap
- `formats.mjs`: reads MicroDVD, MPL2, TMPlayer, SRT, VTT and ASS, and old Polish encodings; writes SRT
- `sync.mjs`: fixes a delay, a wrong video speed, or another cut of the film

You need your own free OpenSubtitles API key. This project is not connected with Stremio or OpenSubtitles. MIT licence.
