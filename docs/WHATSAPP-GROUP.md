# WhatsApp group button

Front Page only. Left to right at the bottom right: **Join/Testify**, **WhatsApp**, **Share**.

| File | What |
|---|---|
| `index.html` | `<a id="frontWhatsappButton">` between the share and join buttons (inside `#frontPage`), plus the stylesheet link and script tag. **Its `href` is the one place the group link lives.** |
| `css/front-whatsapp.css` | Same size, padding, radius, teal icon colours and hover as `#frontFormsButton`; sits one slot left of Share (66px wide screens; on phones one button width + 4px, from the shared `--fb-*` variables in `css/front-page.css`) |
| `css/front-forms.css` | The Join button moved one more slot left (132px on wide screens; two button widths + gaps on phones) |
| `js/frontWhatsapp.js` | Press-and-hold on the button shares the picture and the group link (below) |
| `assets/whatsapp-group-3x2.jpeg` | The picture that is shared (3:2, 1500 x 1000). The original square `assets/whatsapp-group.jpeg` is no longer used by the app; keep or delete it |
| `frontWhatsapp.test.mjs` | `node frontWhatsapp.test.mjs` |

Nothing goes through the Worker: no route, no `run_worker_first` entry.

## Tap = join. Press and hold = share (mainly for administrators)

A normal tap opens the group's invite page in a new tab. **Press and hold the button for about half a second, then let go** to share the group instead. The button swells slightly once the hold has registered.

The share sheet opens with the picture and this message (the link is the button's own `href`):

```
Join our WhatsApp Community
https://chat.whatsapp.com/CcAzxSWS02R4AxaLzPSM96

Genesis 1:2-3
2 And the earth was without form, and void; and darkness was upon the face of the deep. And the Spirit of God moved upon the face of the waters.
3 And God said, Let there be light: and there was light

*...pay it forward by passing it on...*
```

WhatsApp receives that as a photo with the message as its caption: the link is tappable, the last line shows in **bold** (WhatsApp bolds text between asterisks), and it survives forwarding. It is a photo, not a link-preview card.

Fallbacks, in order:

1. **Picture + message**: browsers that can share files (Android Chrome, iOS Safari 15+, Chrome / Edge / Safari on Windows and Mac).
2. **Message only** (no picture): a share sheet without file support, or the picture could not be loaded.
3. **Copy the whole message** and show the "link copied" picture: no share sheet at all (for example Firefox on a computer). Pasted into WhatsApp it keeps the bold.

Other ways in: **Shift+Enter** on the focused button, or the console: `FrontWhatsapp.share()` / `FrontWhatsapp.url()`.

How it behaves:

* The share opens when the finger is **lifted** (browsers require a finished tap for the share sheet).
* The picture is fetched about a quarter of a second into a press, so an ordinary tap never downloads it. If it is not ready at release the share waits up to 1.5 seconds, then falls back to the link alone. It is kept in memory afterwards.
* A hold that is moved away or cancelled shares nothing. The tap that follows a shared hold is swallowed so it does not also open WhatsApp.
* The browser's own press-and-hold menu is switched off on this button on touch screens. A mouse right-click still gives the normal menu ("Copy link address" gives the group link).
* The link is put in the message text, not in a separate link field, because some phones drop the link field when a picture is attached.
* The button's tooltip and screen-reader label read "Join our WhatsApp Community" and say nothing about the gesture, on purpose. To advertise it, edit `title` / `aria-label` in `index.html`.

If a phone shows the picture but **not the caption** in WhatsApp, that phone's share sheet is dropping the text; the link then has to be pasted by hand.

## Why the picture is 3:2

Measured from a screenshot of a real phone: in the chat bubble WhatsApp shows a **3:2 landscape window** from the middle of the photo. A square picture therefore lost about 17% off its top and bottom (the INVITATION title and the Site Visit line), while desktop WhatsApp showed it whole. The shared picture is now the invitation, unchanged, centred on a 1500 x 1000 canvas whose sides are filled by extending the artwork's edges, so the phone window shows all of it. Tapping the photo in the chat shows the whole picture on any device.

If you redo the artwork: keep it 3:2, and keep anything important about 3% in from every edge (phones also zoom in very slightly). If a different phone or WhatsApp version still crops it, the next step is a wider canvas such as 16:9.

## Changing things

* **Group link**: the `href` of `#frontWhatsappButton` in `index.html`. That is all.
* **Picture**: replace `assets/whatsapp-group-3x2.jpeg` (keep it **3:2**, see below). It is sent as a photo and WhatsApp recompresses it, so there is no preview-card size limit any more; a smaller file only means it is ready sooner after the press begins (this one is about 175 KB). To use another file name change `IMAGE_SRC` in `js/frontWhatsapp.js` (and use a new name when you replace it, so phones do not keep showing the old cached picture).
* **Message**: `SHARE_TITLE` and `SHARE_DESCRIPTION` in `js/frontWhatsapp.js`. The link always goes between them. Wrap text in `*asterisks*` for bold in WhatsApp (other apps, such as Telegram or iMessage, show the asterisks as they are). WhatsApp allows captions up to 1,024 characters; this one is about 350.
* **Hold time** and the other timings: the constants at the top of `js/frontWhatsapp.js`.

## History

The first version shared a `/whatsapp` address on the app's own domain (a Worker route with link-preview tags that redirected to the group). It was replaced because the redirect was awkward; that route, its `run_worker_first` entry and its test are gone.
