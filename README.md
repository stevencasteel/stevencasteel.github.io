# Steven's Arcade

The front page of **https://stevencasteel.github.io/**: one TV and a shelf of cartridges.
Pick one and it goes into the console, the screen plays real gameplay from that game, and
Start takes you there.

- Click or tap a cartridge to put it in. Click it again, or press Start, to play.
- Arrow keys and Enter work. So does a controller (d-pad to browse, A to play).
- Without JavaScript every cartridge is still a plain link to its game.
- With reduced motion, nothing flies or autoplays.

Static files, no build step, no dependencies. GitHub Pages serves the repo as it is.

```
index.html            the page; each cartridge <a> carries that game's text and controls
404.html              "No cartridge": shown for any missing address on this host
assets/css/arcade.css
assets/js/arcade.js
assets/video/         a short silent loop per game, fetched only when its cartridge goes in
assets/img/covers/    cartridge labels and first frames (400w and 800w WebP)
tools/record.js       re-records the loops from the live games
client-intake/        a separate utility page, not linked from the arcade
```

## Adding a game

1. Add `assets/img/covers/<slug>-400.webp` and `-800.webp` (16:10) and
   `assets/video/<slug>.mp4` (720×540, a few seconds, no audio).
2. In `index.html`, copy one cartridge `<li>` and edit its link, `--c` colour and `data-*`
   fields. `data-keys` is `"← →:Move|X:Jump"`; `data-touch="1"` means it plays on a phone.
3. Add it to the JSON-LD list in the `<head>`, to `404.html` and to `sitemap.xml`, and
   update the "Nine free games" wording (page, meta description, share image).

## Refreshing a game's preview

```bash
node tools/record.js star-castle
```

The recorder runs the live game on a faked clock, plays it with a small script and encodes
the frames (needs Playwright with Chromium, and ffmpeg). Add `probe` to see what the script
is doing before encoding. Silk's loop is the exception: it was made from the screenshots in
its repo.

Font: [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), SIL OFL 1.1.
