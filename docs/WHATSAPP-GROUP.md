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
| `worker-whatsapp.test.mjs` | `cp worker.js worker.mjs && node worker-whatsapp.test.mjs` |

## Two addresses for the same group

* The button links **straight to** `https://chat.whatsapp.com/CcAzxSWS02R4AxaLzPSM96` (opens in a new tab; no script, no extra hop).
* `https://<your domain>/whatsapp` is the address to **share**. Pasted into WhatsApp and similar apps it shows `assets/whatsapp-group.jpeg`; opened by a person it forwards to the group at once. (A chat.whatsapp.com link pasted directly shows WhatsApp's own card, which this app cannot change.)

## Changing things

* **Group link**: change `WHATSAPP_GROUP_URL` in `worker.js` AND the `href` of `#frontWhatsappButton` in `index.html`.
* **Card image**: replace `assets/whatsapp-group.jpeg` (same name). If its size is not 960 x 960, update `WHATSAPP_PREVIEW_IMAGE_SIZE`. Chat apps keep their own copy of a preview for a while.
* **Card title / text**: `WHATSAPP_PREVIEW_TITLE` and `WHATSAPP_PREVIEW_DESCRIPTION` in `worker.js`.
* **Cost**: `/whatsapp` reads no KV and writes nothing; the image is a static asset (free). Only the small page invokes the Worker, and only when someone opens or previews the shared address.
