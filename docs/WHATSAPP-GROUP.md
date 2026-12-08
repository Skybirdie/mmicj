# WhatsApp group button

Front Page only. Left to right at the bottom right: **Join/Testify**, **WhatsApp**, **Share**.

| File | What |
|---|---|
| `index.html` | `<a id="frontWhatsappButton">` between the share and join buttons (inside `#frontPage`), plus the stylesheet link and script tag. **Its `href` is the one place the group link lives.** |
| `css/front-whatsapp.css` | Same size, padding, radius, teal icon colours and hover as `#frontFormsButton`; sits one slot left of Share (66px wide screens, 64px at 700px and narrower) |
| `css/front-forms.css` | The Join button moved one more slot left (132px / 128px) |
| `js/frontWhatsapp.js` | Press-and-hold on the button shares the picture and the group link (below) |
| `assets/whatsapp-group.jpeg` | The picture that is shared |
| `frontWhatsapp.test.mjs` | `node frontWhatsapp.test.mjs` |

Nothing goes through the Worker: no route, no `run_worker_first` entry.

## Tap = join. Press and hold = share (mainly for administrators)

A normal tap opens the group's invite page in a new tab. **Press and hold the button for about half a second, then let go** to share the group instead. The button swells slightly once the hold has registered.

The share sheet opens with the picture and the message "Join our WhatsApp group" plus the group link. WhatsApp receives that as a photo with the link in its caption (the link is tappable and survives forwarding; it is a photo, not a link-preview card). Fallbacks, in order:

1. **Picture + link**: browsers that can share files (Android Chrome, iOS Safari 15+, Chrome / Edge / Safari on Windows and Mac).
2. **Link only**: a share sheet without file support, or the picture could not be loaded.
3. **Copy the link** and show the "link copied" picture: no share sheet at all (for example Firefox on a computer).

Other ways in: **Shift+Enter** on the focused button, or the console: `FrontWhatsapp.share()` / `FrontWhatsapp.url()`.

How it behaves:

* The share opens when the finger is **lifted** (browsers require a finished tap for the share sheet).
* The picture is fetched about a quarter of a second into a press, so an ordinary tap never downloads it. If it is not ready at release the share waits up to 1.5 seconds, then falls back to the link alone. It is kept in memory afterwards.
* A hold that is moved away or cancelled shares nothing. The tap that follows a shared hold is swallowed so it does not also open WhatsApp.
* The browser's own press-and-hold menu is switched off on this button on touch screens. A mouse right-click still gives the normal menu ("Copy link address" gives the group link).
* The link is put in the message text, not in a separate link field, because some phones drop the link field when a picture is attached.
* The public tooltip and screen-reader label are unchanged on purpose. To advertise the gesture, edit `title` / `aria-label` in `index.html`.

If a phone shows the picture but **not the caption** in WhatsApp, that phone's share sheet is dropping the text; the link then has to be pasted by hand.

## Changing things

* **Group link**: the `href` of `#frontWhatsappButton` in `index.html`. That is all.
* **Picture**: replace `assets/whatsapp-group.jpeg` (same name). It is sent as a photo and WhatsApp recompresses it, so there is no preview-card size limit any more; a smaller file only means it is ready sooner after the press begins (800 x 800 at quality 85 is about 100 KB). Keep the file name, or change `IMAGE_SRC` and `IMAGE_NAME` in `js/frontWhatsapp.js`.
* **Message**: `SHARE_TITLE` and `SHARE_TEXT` in `js/frontWhatsapp.js` (the link is added after the text).
* **Hold time** and the other timings: the constants at the top of `js/frontWhatsapp.js`.

## History

The first version shared a `/whatsapp` address on the app's own domain (a Worker route with link-preview tags that redirected to the group). It was replaced because the redirect was awkward; that route, its `run_worker_first` entry and its test are gone.
