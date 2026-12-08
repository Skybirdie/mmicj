/*
 * WhatsApp group button + /whatsapp preview page tests.
 *   cp worker.js worker.mjs && node worker-whatsapp.test.mjs
 * (worker.mjs is a throwaway copy; it is excluded by .assetsignore.)
 */
import fs from "node:fs";
import worker from "./worker.mjs";

const GROUP = "https://chat.whatsapp.com/CcAzxSWS02R4AxaLzPSM96";

/* width / height of a JPEG, read from its header (no image library needed) */
function jpegSize(buf) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xFF) { i++; continue; }
    if ((m >= 0xC0 && m <= 0xCF) && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}
const IMG = fs.readFileSync("assets/whatsapp-group.jpeg");
const IMG_SIZE = jpegSize(IMG);
const ctx = { waitUntil() {} };
let failures = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "PASS" : "FAIL") + "  " + name + (extra ? "  [" + extra + "]" : "")); if (!ok) failures++; };

/* the route reads no KV and no asset: an env with neither must still work */
const env = { ASSETS: { fetch: async req => new Response("asset:" + new URL(req.url).pathname) } };

// ---- /whatsapp ----------------------------------------------------------
{
  const BASE = "https://example.workers.dev";
  const res = await worker.fetch(new Request(BASE + "/whatsapp"), env, ctx);
  const html = await res.text();
  check("GET /whatsapp answers 200 html", res.status === 200 && /text\/html/.test(res.headers.get("content-type") || ""));
  check("og:image is the whatsapp-group image on this host", html.includes(`<meta property="og:image" content="${BASE}/assets/whatsapp-group.jpeg">`));
  check("image is square (1:1)", !!IMG_SIZE && IMG_SIZE.w === IMG_SIZE.h, IMG_SIZE ? IMG_SIZE.w + "x" + IMG_SIZE.h : "unreadable");
  check("og:image size hints match the real image (update WHATSAPP_PREVIEW_IMAGE_SIZE in worker.js if you resize it)",
    !!IMG_SIZE && html.includes(`og:image:width" content="${IMG_SIZE.w}"`) && html.includes(`og:image:height" content="${IMG_SIZE.h}"`));
  check("image is under 300 KB (WhatsApp skips large preview images)", IMG.length < 300 * 1024, Math.round(IMG.length / 1024) + " KB");
  check("og:url is the /whatsapp address", html.includes(`<meta property="og:url" content="${BASE}/whatsapp">`));
  check("og:title and twitter card present", /og:title" content="Join our WhatsApp group"/.test(html) && /twitter:card" content="summary_large_image"/.test(html));
  check("redirects to the group (meta refresh)", html.includes(`<meta http-equiv="refresh" content="0; url=${GROUP}">`));
  check("redirects to the group (script)", html.includes(`location.replace("${GROUP}")`));
  check("fallback link in the body", html.includes(`<a href="${GROUP}">`));
  check("short public cache", /max-age=\d+/.test(res.headers.get("cache-control") || ""));

  const other = await worker.fetch(new Request("https://mmicj.com/whatsapp"), env, ctx);
  check("og:image follows the host (custom domain)", (await other.text()).includes('content="https://mmicj.com/assets/whatsapp-group.jpeg"'));

  const head = await worker.fetch(new Request(BASE + "/whatsapp", { method: "HEAD" }), env, ctx);
  check("HEAD /whatsapp answers 200", head.status === 200);

  const post = await worker.fetch(new Request(BASE + "/whatsapp", { method: "POST", body: "x" }), env, ctx);
  check("POST /whatsapp is not the preview page", !(await post.text()).includes("og:image"));
}

// ---- files that must agree with it ---------------------------------------
{
  const index = fs.readFileSync("index.html", "utf8");
  const wr = fs.readFileSync("wrangler.jsonc", "utf8");
  const formsCss = fs.readFileSync("css/front-forms.css", "utf8");
  const waCss = fs.readFileSync("css/front-whatsapp.css", "utf8");
  const sharePos = index.indexOf('id="frontShareButton"');
  const waPos = index.indexOf('id="frontWhatsappButton"');
  const formsPos = index.indexOf('id="frontFormsButton"');

  check("index.html: button href is the group link", new RegExp(`id="frontWhatsappButton"[^>]*href="${GROUP}"`, "s").test(index));
  check("index.html: opens in a new tab safely", /id="frontWhatsappButton"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/s.test(index));
  check("index.html: icon-only (svg, no visible text) with an accessible name", /id="frontWhatsappButton"[^>]*aria-label="Join our WhatsApp group"[^>]*>\s*<svg/s.test(index));
  check("index.html: markup sits between the share and join buttons", sharePos > 0 && sharePos < waPos && waPos < formsPos);
  check("index.html: stylesheet is linked", /css\/front-whatsapp\.css\?v=\w+/.test(index));
  check("index.html: WhatsApp button is inside #frontPage (before its closing tag)", index.indexOf("</section>", waPos) > waPos && index.lastIndexOf('id="frontPage"', waPos) > 0);
  check("wrangler.jsonc: /whatsapp runs the Worker first", /run_worker_first[^\]]*"\/whatsapp"/.test(wr));
  check("assets/whatsapp-group.jpeg exists", fs.existsSync("assets/whatsapp-group.jpeg"));

  // one slot each, left to right: forms, whatsapp, share
  check("css: whatsapp is one slot left of share (66px / 64px)",
    /#frontWhatsappButton\{[^}]*right:calc\(clamp\(60px,5vw,20%\) \+ 66px\)/.test(waCss) &&
    /right:calc\(clamp\(5px,5vw,15%\) \+ 64px\)/.test(waCss));
  check("css: join button moved one more slot left (132px / 128px)",
    /#frontFormsButton\{[^}]*right:calc\(clamp\(60px,5vw,20%\) \+ 132px\)/.test(formsCss) &&
    /right:calc\(clamp\(5px,5vw,15%\) \+ 128px\)/.test(formsCss));
  check("css: same size, padding, radius, icon size and colours as the join button",
    ["width:60px", "height:60px", "padding:8px", "border-radius:8px", "color:#5eead4", "width:78%", "height:78%"]
      .every(t => waCss.includes(t) && formsCss.includes(t)));
  check("css: same bottom offsets (wide 0, narrow clamp(110px,20vw,25%))", /bottom:0;/.test(waCss) && /bottom:clamp\(110px,20vw,25%\)/.test(waCss));
  check("icon uses the same teal gradient stops as the join icon",
    ["#d9fff6", "#7ef0dc", "#2fc4b2"].every(c => index.split(c).length - 1 >= 2));
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
