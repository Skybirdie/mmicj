# WhatsApp group button

Front Page only. Left to right at the bottom right: **Join/Testify**, **WhatsApp**, **Share**.

| File | What |
|---|---|
| `index.html` | `<a id="frontWhatsappButton">` between the share and join buttons (inside `#frontPage`), plus the stylesheet link |
| `css/front-whatsapp.css` | Same size, padding, radius, teal icon colours and hover as `#frontFormsButton`; sits one slot left of Share (66px wide screens, 64px at 700px and narrower) |
| `css/front-forms.css` | The Join button moved one more slot left (132px / 128px) |
| `worker.js` | `/whatsapp`: a small page with link-preview (Open Graph) tags that sends visitors to the group |
| `wrangler.jsonc` | `"/whatsapp"` added to `run_worker_first` |
| `assets/whatsapp-group.jpeg` | The card image (960 x 960) |
| `js/frontWhatsapp.js` | Press-and-hold on the button shares the `/whatsapp` link (see below) |
| `worker-whatsapp.test.mjs` | `cp worker.js worker.mjs && node worker-whatsapp.test.mjs` |
| `frontWhatsapp.test.mjs` | `node frontWhatsapp.test.mjs` |

## Two addresses for the same group

* The button links **straight to** `https://chat.whatsapp.com/CcAzxSWS02R4AxaLzPSM96` (opens in a new tab; no script, no extra hop).
* `https://<your domain>/whatsapp` is the address to **share**. Pasted into WhatsApp and similar apps it shows `assets/whatsapp-group.jpeg`; opened by a person it forwards to the group at once. (A chat.whatsapp.com link pasted directly shows WhatsApp's own card, which this app cannot change.)

## Sharing the group link (hidden gesture, mainly for administrators)

A normal tap joins the group. **Press and hold the button for about half a second, then let go** to share the app's own `/whatsapp` address instead:

* **Phones / tablets**: opens the native share sheet (title, text, link). Send it to a chat and the card shows `assets/whatsapp-group.jpeg`; forwarding that message keeps the card.
* **No share sheet** (some desktop browsers): copies the link and shows the same "link copied" picture as the front share button.
* **Keyboard**: Shift+Enter on the focused button. **Console**: `FrontWhatsapp.share()` / `FrontWhatsapp.url()`.
* The share opens when the finger is **lifted** (browsers require a finished tap). The button swells slightly once the hold has registered. A hold that is moved away or cancelled shares nothing, and the tap that follows a shared hold is swallowed so it does not also open WhatsApp.
* The link follows the address the app was opened from, so open the app on the address you want people to see (for example the custom domain) before sharing.
* The public tooltip and screen-reader label are unchanged on purpose. To advertise the gesture, edit `title` / `aria-label` in `index.html`.
* A chat app builds the card itself when the link is sent, and keeps it for a while. If you change the image or text and the old card still appears, wait, or share `/whatsapp?x=2` by hand (anything after `?` is ignored by the page) to get around the app's saved copy.

## Card image size

Keep it **square (1:1)** and **well under 300 KB**; WhatsApp shows a square image as a small thumbnail, so size is not about sharpness. **600 x 600 JPEG, quality about 82** (roughly 60 to 70 KB) is a good target; 800 x 800 (about 90 to 105 KB) if you want it crisper. After resizing, change `WHATSAPP_PREVIEW_IMAGE_SIZE` in `worker.js` to the new number. `worker-whatsapp.test.mjs` fails if the image is not square, is over 300 KB, or does not match that number.

## Changing things

* **Group link**: change `WHATSAPP_GROUP_URL` in `worker.js` AND the `href` of `#frontWhatsappButton` in `index.html`.
* **Card image**: replace `assets/whatsapp-group.jpeg` (same name). If its size is not 960 x 960, update `WHATSAPP_PREVIEW_IMAGE_SIZE`. Chat apps keep their own copy of a preview for a while.
* **Card title / text**: `WHATSAPP_PREVIEW_TITLE` and `WHATSAPP_PREVIEW_DESCRIPTION` in `worker.js`.
* **Cost**: `/whatsapp` reads no KV and writes nothing; the image is a static asset (free). Only the small page invokes the Worker, and only when someone opens or previews the shared address.
