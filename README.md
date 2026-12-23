# YTD for Windows

Download video and audio from YouTube and hundreds of other sites: paste a link, press Enter. Hebrew and English.
The Windows sibling of [YTD for Mac](https://github.com/eliyahillel/YTD), built on
[yt-dlp](https://github.com/yt-dlp/yt-dlp) and ffmpeg, which come inside the app.

אפליקציה להורדת סרטונים ואודיו מיוטיוב ומעוד מאות אתרים, בעברית ובאנגלית.

## Features

- Resolution and codec (H.264, VP9, AV1) from what the video actually offers; MP3 / M4A audio
- Subtitles, thumbnail, description, embedded details and cover art
- Clips by time (`145` → `01:45`) or chapter, whole playlists into a numbered folder, live stream recording
- Recovers by itself from dropped connections, YouTube blocks, broken files and stalls
- Advanced: any yt-dlp parameter, a visual format picker, ffmpeg processing after the download
- **YTDavinci**: a panel for DaVinci Resolve Studio that downloads straight into the project
- Updates itself, and yt-dlp

Windows 10 or later, 64-bit.

## Development

```
npm ci
npm test                       # the logic
npm run vendor                 # the pinned Windows tools, into vendor/
node scripts/check-app.mjs     # the whole app with real downloads from a local test site
npm start
npm run dist                   # dist/YTD-Setup.exe (also works on a Mac)
```

MIT license. Programs inside the app keep their own: [licenses/THIRD-PARTY.txt](licenses/THIRD-PARTY.txt).
