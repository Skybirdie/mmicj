# Front Page forms: Join and Testify!

A small button (two people and a plus sign, light-teal gradient) sits two slots left of the share button (the WhatsApp group button, see `docs/WHATSAPP-GROUP.md`, sits in the slot between them).
Tapping it opens a little menu above it with **Join** and **Testify**. Each opens a form window
(a centred window on wide screens, a bottom sheet on phones).

## Files in this update
| File | Change |
|---|---|
| `js/frontForms.js` | NEW. The menu, both forms, the confirmation windows, the security check and the uploads |
| `css/front-forms.css` | NEW. Button position and look, menu, windows (light and dark) |
| `index.html` | 3 small additions: the stylesheet link, the `#frontFormsButton` markup inside `#frontPage`, the script tag (and `birthdayParty.js?v=bp7`) |
| `js/birthdayParty.js` | The birthday row now stops at the left edge of whichever button is further left (the new button or the share button); the pause between welcome > birthdays > anniversaries is now 2 seconds (was 3) |
| `birthdayParty.test.mjs`, `BIRTHDAY-PARTY-NOTES.txt` | Updated to say 2 seconds (the test now checks for it) |

Nothing else changed. The front page, share panel, service worker and Worker are untouched.

## Switching Join and Testify on and off (backend)
Each form has its own switch. Cloudflare dashboard, then the **mmicj** Worker, then **Settings, Variables and Secrets**: add a plain variable.

| Variable | Controls |
|---|---|
| `JOIN_BUTTON_ENABLED` | the **Join** row of the menu |
| `TESTIFY_BUTTON_ENABLED` | the **Testify** row of the menu |

| Value | Result |
|---|---|
| `true`, or the variable not set | That form works as usual |
| `false`, `0`, `off` or `no` | That form stays in the menu but is **dimmed and cannot be tapped** (its tooltip says "Not available right now") |

Both are ON by default (nothing to set). To pause only Join, add `JOIN_BUTTON_ENABLED = false`; to switch it back on, change it to `true` or delete the variable.
If **both** are off, the small button next to Share is dimmed and cannot be tapped either.

No deploy is needed: the next page load follows the variables. `keep_vars` is on in `wrangler.jsonc`, so values set in the dashboard
survive later deploys. Do **not** also add them to `vars` in `wrangler.jsonc`: a value in that file would replace the dashboard value on every deploy.
Any other value (a typo, for example) counts as ON, so a form can never be switched off by accident.

How it works: the Worker writes `window.__MMICJ_JOIN_ENABLED` and `window.__MMICJ_TESTIFY_ENABLED` (`true`/`false`) into the page's `<head>` (it already rewrites the page for the link preview,
so this costs no extra request). `js/frontForms.js` reads them. Links that carry a Glide contract (`?contract=`, `?contractz=`, `?k=`) are passed to the
page untouched by the Worker, so on those both forms are shown as ON.
The switches dim and disable the controls in the app; they do not change the intake Worker (`mmicj-intake`), which would still accept a request sent to it directly.

## Settings (top of `js/frontForms.js`)
* `INTAKE_URL` = `https://mmicj-intake.meditation-mornings-icj.workers.dev`
* `TURNSTILE_SITE_KEY` = your public site key. Leave it `""` only for local testing (the Worker then must not have `TURNSTILE_SECRET`).

## How it behaves
* **Nothing is sent until the final button.** Typing, choosing files and opening or closing the window stay in the browser.
  Join sends on **Join**. Testify sends on **Send, then Yes, send it** (the second step is the confirmation).
* **Nothing is loaded with the front page** except the small button, one stylesheet and this script.
  The security check (Cloudflare Turnstile) loads only when a form is first opened.
* **Join:** name (required), birthday as month and day (optional), email and phone (at least one of the two is required: "Please provide at least 1 contact method for our records."), consent box.
  Confirmation: "Welcome to the MMicj garden! Let's grow together."
  The confirmation circle shows `assets/garden.png` (set by `JOIN_DONE_IMAGE`); if the picture is missing or fails to load, the drawn sprout circle shows instead.
* **Testify!:** Title and Name or nickname (required), Description, Media upload (photo, video or PDF, type detected from the file),
  Audio upload (switched off, with a note, when the media is a video), "Share anonymously" (only the admins ever see the name).
  When the media is a PDF, one optional choice appears: **Allow voice**, **Request music** or **Silent reading** (sent to the intake
  as `pdfReading` = `voice`, `music` or `silent`, in both `/api/testify` and `/api/testify/finish`). **Clear choice** removes it, and so does
  removing the PDF. With a choice and an uploaded audio file together, a note says the audio may take precedence and Admin decides.
  Text alone, a file alone, or both are fine. There is no date or release field: the time is stamped by the Worker and every
  testimony is a draft until an admin decides.
* **Files** go straight from the phone to R2 with a progress bar. The window cannot be closed while sending.
  If a send fails, **Try again** resumes without losing what was typed or chosen.
* **After sending** the form is emptied, and the confirmation window shows (Testify: "Your testimony has been sent." and Revelation 12:11 (KJV)).
* Limits (the Worker enforces them again): photo 15 MB, video 200 MB, PDF 25 MB, audio 25 MB, description 5,000 characters.

## Before it works live
1. Deploy the app as usual (these are plain static files).
2. In Turnstile, the widget's hostnames must include every address the app is served from (`mmicj.com`, `mmicj.meditation-mornings-icj.workers.dev`).
3. The intake Worker's `ALLOWED_ORIGINS` (default already lists both) and the private bucket's CORS rule must include the same addresses.
4. Try it: send a test Join and a test text Testify from the app. In the Cloudflare dashboard, open R2, then `mmicj-portal-private`, then `inbox/`.
   You should see `members/<id>/entry.json`, `testimonies/<id>/entry.json` and `latest.json`. Delete the test entries there afterwards.
   (The portal's Inbox screen is the next step.)
5. Try one photo or audio testimony too: it checks the R2 upload settings (CORS and the access key) end to end.

## If something looks wrong
* **"Not allowed from here":** the page's address is missing from `ALLOWED_ORIGINS`.
* **"We could not confirm you are a person":** the Turnstile hostnames or secret do not match the site key.
* **Text sends but a photo / audio does not:** the private bucket's CORS rule or the R2 access key / account id settings on `mmicj-intake`.
* **The birthday row sits under the new button:** make sure `birthdayParty.js?v=bp7` is the deployed file.
