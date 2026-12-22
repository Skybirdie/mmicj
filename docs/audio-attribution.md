# Music attribution

When a slideshow has separate audio playing, a tiny music icon appears at the
bottom-left of the viewer with the first few words of the credit beside it.
After about 4 seconds the words fade and a quiet icon remains. Hover (mouse) or
click/tap/Enter on the icon to see the complete credit in a small teal box.
Escape closes the box (and only the box).

## Where the credit comes from

* **A track attached to an item**: a new optional item field, `audioAttribution`. The admin portal fills it automatically from the
  credit saved for that audio file in its Media Library (no typing per item). `audio: { url, attribution }`
  is also accepted.
* **A track picked from the Music library**: `assets/slideshowMusic/manifest.json`.
  Entries may stay plain filenames, or become objects:

      { "file": "strings-melody-1.mp3", "title": "Strings Melody",
        "attribution": "\"Strings Melody 1\" by Artist\nCC BY 4.0 - source link" }

No credit text = nothing is shown. Nothing changes for items that have none.

## Where it shows

* Slideshow viewer (library AND Share Mode, which reuses it)
* Front Page centerpiece slideshows

It is drawn inside the viewer element, so it also appears in fullscreen.

## Files

* `js/audioAttribution.js`, `css/audio-attribution.css` (new, self-contained)
* `js/slideshowViewer.js`, `js/frontMediaRenderer.js` (small hooks)
* `js/contentContract.js`, `js/glideContract.js`, `js/shareManager.js`, `worker.js`
  (carry the field; it is only stored when present, so existing catalog records are
  not rewritten and no extra KV writes happen)
* Tunables at the top of `audioAttribution.js`: `PREVIEW_WORDS` (4), `PREVIEW_MS` (4000)

Test: `node audioAttribution.test.mjs` (copy worker.js to worker.mjs first for the worker part).
