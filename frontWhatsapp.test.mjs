/* WhatsApp button tests (front end): node frontWhatsapp.test.mjs
   Covers the press-and-hold share (picture + link) and the files that must agree with it. */
import fs from 'fs';
import vm from 'vm';
const here = p => new URL(p, import.meta.url).pathname;
const SRC = fs.readFileSync(here('./js/frontWhatsapp.js'), 'utf8');
let fails = 0;
const ok = (c, m) => { if (!c) { console.log('FAIL', m); fails++; } else console.log('ok  ', m); };
const GROUP = 'https://chat.whatsapp.com/CcAzxSWS02R4AxaLzPSM96';

/* a small fake page: controllable clock and timers, a button that records its listeners,
   and stand-ins for fetch, File, the share sheet and the clipboard */
function env(opts = {}) {
  let now = 1000;
  const timers = [];
  let nextId = 1;
  const fakeSetTimeout = (fn, ms) => { const id = nextId++; timers.push({ id, at: now + ms, fn }); return id; };
  const fakeClearTimeout = id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); };
  const advance = ms => {
    const target = now + ms;
    for (;;) {
      const due = timers.filter(t => t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at; due.fn();
    }
    now = target;
  };

  const mkEl = () => ({
    dataset: {}, attrs: {}, style: {}, listeners: {}, className: '', id: '', src: '',
    classList: { s: new Set(), add(c) { this.s.add(c); }, remove(c) { this.s.delete(c); }, contains(c) { return this.s.has(c); } },
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
    addEventListener(t, f, cap) { (this.listeners[t] = this.listeners[t] || []).push({ f, cap: !!cap }); },
    appendChild(c) { return c; }, remove() {}, select() {}, setSelectionRange() {}
  });
  const button = mkEl();
  button.attrs.href = opts.href === undefined ? GROUP : opts.href;
  const fire = (type, init = {}) => {
    const e = { type, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...init };
    (button.listeners[type] || []).forEach(l => l.f(e));
    return e;
  };

  const calls = { share: [], copy: [], execCopy: 0, vibrate: 0, fetch: [] };

  /* fetch: 'ok' (default), 'fail' (network error), 'status' (404), 'slow' (answered by hand) */
  const mode = opts.fetchMode || 'ok';
  const slow = { resolve: null };
  const fetchStub = url => {
    calls.fetch.push(url);
    if (mode === 'fail') return Promise.reject(new Error('offline'));
    const res = { ok: mode !== 'status', blob: () => Promise.resolve({ type: opts.blobType === undefined ? 'image/jpeg' : opts.blobType }) };
    if (mode === 'slow') return new Promise(r => { slow.resolve = () => r(res); });
    return Promise.resolve(res);
  };
  class FileStub { constructor(parts, name, o) { this.parts = parts; this.name = name; this.type = o && o.type; } }

  const navigator = {};
  if (opts.share !== false) {
    navigator.share = d => {
      calls.share.push(d);
      const rej = (opts.shareRejects || [])[calls.share.length - 1];
      return rej ? Promise.reject(Object.assign(new Error(rej), { name: rej })) : Promise.resolve();
    };
  }
  if (opts.canShare !== false) {
    navigator.canShare = d => !(d && d.files && opts.filesUnsupported);
  }
  if (opts.clipboard !== false) {
    navigator.clipboard = { writeText: t => { calls.copy.push(t); return opts.clipboardFails ? Promise.reject(new Error('denied')) : Promise.resolve(); } };
  }
  navigator.vibrate = () => { calls.vibrate++; };

  const feedbackEls = {};
  const doc = {
    readyState: 'complete',
    getElementById: id => id === 'frontWhatsappButton' && !opts.noButton ? button : (feedbackEls[id] || null),
    createElement() { return mkEl(); },
    addEventListener() {},
    execCommand() { calls.execCopy++; return true; },
    body: { appendChild(c) { if (c.id) feedbackEls[c.id] = c; return c; } }
  };
  const win = {
    document: doc, navigator, Date: { now: () => now }, console, File: FileStub, fetch: fetchStub, Promise,
    setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, requestAnimationFrame: f => f()
  };
  win.window = win; vm.createContext(win);
  vm.runInContext(SRC, win);
  const flush = () => new Promise(r => setTimeout(r, 0));
  return { win, button, fire, advance, calls, feedbackEls, flush, slow };
}

const touch = (id = 1) => ({ pointerId: id, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 100 });
const mouse = (id = 1) => ({ pointerId: id, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 100, clientY: 100 });
const TITLE = 'Join our WhatsApp Community';
const DESC = [
  'Genesis 1:2-3',
  '2 And the earth was without form, and void; and darkness was upon the face of the deep. And the Spirit of God moved upon the face of the waters.',
  '3 And God said, Let there be light: and there was light',
  '',
  '*...pay it forward by passing it on...*'
].join('\n');
const msgFor = url => TITLE + '\n' + url + '\n\n' + DESC;
const MESSAGE = msgFor(GROUP);
const keys = o => Object.keys(o).sort().join(',');

/* press, wait long enough for the picture to load and the hold to register, release */
async function holdAndRelease(e, pointer = touch) {
  e.fire('pointerdown', pointer());
  e.advance(300); await e.flush();
  e.advance(300);
  return e.fire('pointerup', pointer());
}

{ /* an ordinary tap: nothing of ours, and the picture is not even downloaded */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(120);
  e.fire('pointerup', touch());
  const click = e.fire('click');
  ok(e.calls.share.length === 0 && e.calls.copy.length === 0, 'tap: nothing is shared or copied');
  ok(e.calls.fetch.length === 0, 'tap: the picture is not downloaded');
  ok(!click.defaultPrevented && !click.stopped, 'tap: the click is left alone, so the link opens the group');
  ok(!e.button.classList.contains('is-armed'), 'tap: no hold cue');
}
{ /* a press that is released before the hold time loads the picture but shares nothing */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(400); await e.flush();
  e.fire('pointerup', touch());
  ok(e.calls.fetch.length === 1 && e.calls.share.length === 0, 'short press: picture loaded ahead, nothing shared');
  ok(!e.fire('click').defaultPrevented, 'short press: the click still opens the group');
}
{ /* the real thing: hold, release, picture + link */
  const e = env();
  e.fire('pointerdown', touch());
  e.advance(200);
  ok(e.calls.fetch.length === 0, 'hold: the picture is not requested before a quarter of a second');
  e.advance(100); await e.flush();
  ok(e.calls.fetch.length === 1 && e.calls.fetch[0] === 'assets/whatsapp-group-3x2.jpeg', 'hold: the picture is requested a quarter of a second in');
  ok(!e.button.classList.contains('is-armed'), 'hold: not armed before the hold time');
  e.advance(300);
  ok(e.button.classList.contains('is-armed') && e.calls.vibrate === 1, 'hold: armed (cue + buzz) after the hold time');
  ok(e.calls.share.length === 0, 'hold: nothing is shared until the finger lifts');
  const up = e.fire('pointerup', touch());
  ok(e.calls.share.length === 1, 'release: the share sheet opens immediately (inside the release)');
  const d = e.calls.share[0];
  ok(d.files && d.files.length === 1 && d.files[0].name === 'whatsapp-group.jpeg' && d.files[0].type === 'image/jpeg', 'release: the picture is attached as whatsapp-group.jpeg (image/jpeg)');
  ok(d.text === MESSAGE && d.title === TITLE, 'release: the message is the title, the group link, then the description');
  ok(!('url' in d), 'release: the link is in the text only, not in a separate url field');
  ok(d.text.indexOf(GROUP) < d.text.indexOf('Genesis 1:2-3') && d.text.indexOf('Genesis 1:2-3') < d.text.indexOf('pay it forward'), 'release: the description comes below the link, in order');
  ok(d.text.endsWith('\n\n*...pay it forward by passing it on...*') && !d.text.includes('**'), 'release: the closing line is wrapped in single asterisks (bold in WhatsApp) and is last');
  ok(d.text.includes('2 And the earth was without form, and void; and darkness was upon the face of the deep. And the Spirit of God moved upon the face of the waters.\n3 And God said, Let there be light: and there was light\n'), 'release: verses 2 and 3 are on their own lines, exactly as written');
  ok(up.defaultPrevented, 'release: pointerup default prevented');
  ok(!e.button.classList.contains('is-armed'), 'release: the cue is cleared');
  const click = e.fire('click');
  ok(click.defaultPrevented && click.stopped, 'release: the click that follows is swallowed (the group does not also open)');
  e.advance(800);
  ok(!e.fire('click').defaultPrevented, 'later: a normal tap is not blocked');
  /* second time: the picture is already in memory */
  await holdAndRelease(e);
  ok(e.calls.share.length === 2 && e.calls.fetch.length === 1, 'second share: uses the picture already loaded (no second download)');
}
{ /* released before the picture arrived: wait for it */
  const e = env({ fetchMode: 'slow' });
  await holdAndRelease(e);
  ok(e.calls.share.length === 0, 'slow picture: the share waits for it');
  e.slow.resolve(); await e.flush();
  ok(e.calls.share.length === 1 && e.calls.share[0].files && e.calls.share[0].files[0].name === 'whatsapp-group.jpeg', 'slow picture: shares with the picture as soon as it arrives');
}
{ /* never arrives: after 1.5 s share the link alone */
  const e = env({ fetchMode: 'slow' });
  await holdAndRelease(e);
  e.advance(1400); await e.flush();
  ok(e.calls.share.length === 0, 'very slow picture: still waiting at 1.4 s');
  e.advance(200); await e.flush();
  ok(e.calls.share.length === 1 && !e.calls.share[0].files && e.calls.share[0].text === MESSAGE && e.calls.share[0].title === TITLE && !('url' in e.calls.share[0]), 'very slow picture: after 1.5 s the same message is shared without the picture');
}
{ /* picture cannot be loaded: link only, and next time it is tried again */
  for (const fetchMode of ['fail', 'status']) {
    const e = env({ fetchMode });
    await holdAndRelease(e); await e.flush();
    ok(e.calls.share.length === 1 && !e.calls.share[0].files && e.calls.share[0].text === MESSAGE, `picture ${fetchMode === 'fail' ? 'offline' : 'not found'}: the message is shared without the picture`);
    e.advance(800);
    const tried = e.calls.fetch.length;
    await holdAndRelease(e); await e.flush();
    ok(e.calls.fetch.length > tried, `picture ${fetchMode === 'fail' ? 'offline' : 'not found'}: the next share tries the picture again`);
  }
}
{ /* a type-less response still becomes a jpeg file */
  const e = env({ blobType: '' });
  const up = await holdAndRelease(e);
  ok(e.calls.share[0].files[0].type === 'image/jpeg', 'picture with no type from the server: sent as image/jpeg');
}
{ /* browser cannot share files */
  const e = env({ filesUnsupported: true });
  await holdAndRelease(e); await e.flush();
  ok(e.calls.share.length === 1 && !e.calls.share[0].files && e.calls.share[0].text === MESSAGE, 'no file sharing: the message is shared without the picture');
}
{ /* browser has no canShare: files are tried, and a failure falls back to the link */
  const e = env({ canShare: false, shareRejects: ['TypeError'] });
  await holdAndRelease(e); await e.flush();
  ok(e.calls.share.length === 2 && e.calls.share[0].files && !e.calls.share[1].files && e.calls.share[1].text === MESSAGE, 'no canShare, file share fails: falls back to the message alone');
}
{ /* share sheet refused, then the link share refused too: copy */
  const e = env({ shareRejects: ['NotAllowedError', 'NotAllowedError'] });
  await holdAndRelease(e); await e.flush(); await e.flush();
  ok(e.calls.share.length === 2, 'both shares refused: both were tried (picture, then link)');
  ok(e.calls.copy.length === 1 && e.calls.copy[0] === MESSAGE, 'both shares refused: the whole message is copied');
  const fb = e.feedbackEls.frontShareCopiedFeedback;
  ok(fb && fb.classList.contains('visible') && fb.src === 'assets/link-copied.gif', 'both shares refused: the link-copied picture is shown');
}
{ /* share sheet closed by the person */
  const e = env({ shareRejects: ['AbortError'] });
  await holdAndRelease(e); await e.flush(); await e.flush();
  ok(e.calls.share.length === 1 && e.calls.copy.length === 0, 'share sheet dismissed: nothing else is tried and nothing is copied');
}
{ /* no share sheet at all */
  const e = env({ share: false });
  await holdAndRelease(e); await e.flush(); await e.flush();
  ok(e.calls.copy.length === 1 && e.calls.copy[0] === MESSAGE, 'no share sheet: the whole message is copied');
  const fb = e.feedbackEls.frontShareCopiedFeedback;
  ok(fb && fb.classList.contains('visible'), 'no share sheet: the link-copied picture is shown');
  e.advance(1200);
  ok(!fb.classList.contains('visible'), 'the picture fades after about a second');
  const c = env({ share: false, clipboardFails: true });
  await holdAndRelease(c); await c.flush(); await c.flush();
  ok(c.calls.execCopy === 1 && c.feedbackEls.frontShareCopiedFeedback, 'clipboard blocked: falls back to the old copy command and still confirms');
}
{ /* the link is the button's own href */
  const e = env({ href: 'https://chat.whatsapp.com/SomethingElse123' });
  await holdAndRelease(e);
  ok(e.calls.share[0].text === msgFor('https://chat.whatsapp.com/SomethingElse123'), 'the shared link is read from the button href (changed in one place only)');
  ok(e.win.FrontWhatsapp.url() === 'https://chat.whatsapp.com/SomethingElse123', 'FrontWhatsapp.url() agrees');
  const bad = env({ href: '#' });
  await holdAndRelease(bad); await bad.flush();
  ok(bad.calls.share.length === 0 && bad.calls.copy.length === 0, 'a button with no proper https link shares nothing');
}
{ /* moving away cancels (and cancels the picture request if it was early) */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(200);
  e.fire('pointermove', { ...touch(), clientX: 100, clientY: 140 });
  e.advance(600); e.fire('pointerup', touch());
  ok(e.calls.share.length === 0 && e.calls.fetch.length === 0 && !e.button.classList.contains('is-armed'), 'moving more than the tolerance cancels the hold (no share, no download)');
  const s = env();
  s.fire('pointerdown', touch()); s.advance(200);
  s.fire('pointermove', { ...touch(), clientX: 104, clientY: 103 });
  s.advance(100); await s.flush(); s.advance(300); s.fire('pointerup', touch());
  ok(s.calls.share.length === 1, 'a small drift during the hold still shares');
  const a = env();
  a.fire('pointerdown', touch()); a.advance(300); await a.flush(); a.advance(300);
  a.fire('pointermove', { ...touch(), clientX: 200, clientY: 100 });
  a.fire('pointerup', touch());
  ok(a.calls.share.length === 0 && !a.button.classList.contains('is-armed'), 'dragging away after the cue appeared cancels it');
}
{ /* pointercancel, mouse leaving, finger leaving */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(600); e.fire('pointercancel', touch()); e.fire('pointerup', touch());
  ok(e.calls.share.length === 0, 'pointercancel cancels');
  const m = env();
  m.fire('pointerdown', mouse()); m.advance(300); m.fire('pointerleave', mouse()); m.advance(600); m.fire('pointerup', mouse());
  ok(m.calls.share.length === 0, 'a mouse that leaves the button cancels');
  const t = env();
  t.fire('pointerdown', touch()); t.advance(300); await t.flush(); t.fire('pointerleave', touch()); t.advance(300); t.fire('pointerup', touch());
  ok(t.calls.share.length === 1, 'a finger is not cancelled by pointerleave (its events are captured)');
}
{ /* mouse hold works; right button and second finger do not start one */
  const e = env();
  await holdAndRelease(e, mouse);
  ok(e.calls.share.length === 1, 'mouse: press and hold shares');
  const r = env();
  r.fire('pointerdown', { ...mouse(), button: 2 }); r.advance(700); r.fire('pointerup', { ...mouse(), button: 2 });
  ok(r.calls.share.length === 0 && r.calls.fetch.length === 0, 'right mouse button never starts a hold');
  const s = env();
  s.fire('pointerdown', { ...touch(2), isPrimary: false }); s.advance(700); s.fire('pointerup', { ...touch(2), isPrimary: false });
  ok(s.calls.share.length === 0, 'a second finger never starts a hold');
}
{ /* browser menus */
  const e = env();
  e.fire('pointerdown', touch());
  ok(e.fire('contextmenu').defaultPrevented, 'touch press: the browser link menu is suppressed');
  e.fire('pointerup', touch());
  ok(!e.fire('contextmenu').defaultPrevented, 'no press in progress: right-click menu is left alone');
  const m = env();
  m.fire('pointerdown', mouse());
  ok(!m.fire('contextmenu').defaultPrevented, 'mouse: right-click menu is left alone');
}
{ /* keyboard */
  const e = env();
  const plain = e.fire('keydown', { key: 'Enter', shiftKey: false });
  ok(e.calls.share.length === 0 && e.calls.fetch.length === 0 && !plain.defaultPrevented, 'Enter alone: the link opens as normal');
  const shifted = e.fire('keydown', { key: 'Enter', shiftKey: true });
  await e.flush(); await e.flush();
  ok(e.calls.share.length === 1 && e.calls.share[0].files && shifted.defaultPrevented, 'Shift+Enter shares the picture and link (loading the picture first)');
}
{ /* no button, and binding once */
  const n = env({ noButton: true });
  ok(typeof n.win.FrontWhatsapp.share === 'function', 'no button on the page: the script loads quietly');
  const e = env();
  const count = () => Object.values(e.button.listeners).reduce((a, l) => a + l.length, 0);
  const before = count();
  vm.runInContext(SRC, e.win);
  ok(before === count() && e.button.dataset.waBound === 'true', 'running the script twice does not bind twice');
}

{ /* the files that must agree with it */
  const index = fs.readFileSync(here('./index.html'), 'utf8');
  const wr = fs.readFileSync(here('./wrangler.jsonc'), 'utf8');
  const worker = fs.readFileSync(here('./worker.js'), 'utf8');
  const formsCss = fs.readFileSync(here('./css/front-forms.css'), 'utf8');
  const waCss = fs.readFileSync(here('./css/front-whatsapp.css'), 'utf8');
  const sharePos = index.indexOf('id="frontShareButton"');
  const waPos = index.indexOf('id="frontWhatsappButton"');
  const formsPos = index.indexOf('id="frontFormsButton"');

  ok(new RegExp(`id="frontWhatsappButton"[^>]*href="${GROUP}"`, 's').test(index), 'index.html: the button links straight to the group');
  ok(/id="frontWhatsappButton"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/s.test(index), 'index.html: opens in a new tab safely');
  ok(/id="frontWhatsappButton"[^>]*aria-label="Join our WhatsApp Community"[^>]*>\s*<svg/s.test(index), 'index.html: icon only, with an accessible name');
  ok(sharePos > 0 && sharePos < waPos && waPos < formsPos, 'index.html: markup sits between the share and join buttons');
  ok(/css\/front-whatsapp\.css\?v=\w+/.test(index), 'index.html: stylesheet is linked');
  ok(/<script src="js\/frontWhatsapp\.js\?v=\w+"><\/script>/.test(index) && index.indexOf('<script src="js/frontWhatsapp.js') > waPos, 'index.html: the script is loaded after the button');
  const IMG_PATH = here('./assets/whatsapp-group-3x2.jpeg');
  ok(fs.existsSync(IMG_PATH), 'assets/whatsapp-group-3x2.jpeg exists');
  ok(new RegExp('IMAGE_SRC\\s*=\\s*"assets/whatsapp-group-3x2\\.jpeg"').test(SRC), 'the script shares that picture');
  /* width / height of a JPEG, read from its header */
  const jpegSize = buf => { let i = 2; while (i + 9 < buf.length) { if (buf[i] !== 0xFF) { i++; continue; } const m = buf[i + 1]; if (m === 0xFF) { i++; continue; } if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }; i += 2 + buf.readUInt16BE(i + 2); } return null; };
  const dim = fs.existsSync(IMG_PATH) ? jpegSize(fs.readFileSync(IMG_PATH)) : null;
  ok(!!dim && Math.abs(dim.w / dim.h - 1.5) < 0.01, 'the shared picture is 3:2 (WhatsApp phones show a 3:2 window)', dim ? dim.w + 'x' + dim.h : 'unreadable');
  ok(!/"\/whatsapp"/.test(wr) && !/WHATSAPP_GROUP/.test(worker), 'the Worker has no /whatsapp route any more (nothing goes through it)');

  const pageCss = fs.readFileSync(here('./css/front-page.css'), 'utf8');
  ok(/#frontWhatsappButton\{[^}]*right:calc\(clamp\(60px,5vw,20%\) \+ 66px\)/.test(waCss) && /right:calc\(var\(--fb-edge\) \+ var\(--fb-size\) \+ var\(--fb-gap\)\)/.test(waCss), 'css: whatsapp is one slot left of share (66px on wide screens; one size + gap on phones)');
  ok(/#frontFormsButton\{[^}]*right:calc\(clamp\(60px,5vw,20%\) \+ 132px\)/.test(formsCss) && /right:calc\(var\(--fb-edge\) \+ 2 \* \(var\(--fb-size\) \+ var\(--fb-gap\)\)\)/.test(formsCss), 'css: join button is one more slot left (132px on wide screens; two sizes + gaps on phones)');

  /* the phone button group: one set of variables, never more than half the screen */
  const edge = /--fb-edge:(clamp\(5px,5vw,15%\));/.exec(pageCss);
  const gapM = /--fb-gap:(\d+)px;/.exec(pageCss);
  const sizeM = /--fb-size:min\((\d+)px,calc\((\d+)vw - (\d+)px\)\);/.exec(pageCss);
  ok(!!edge && !!gapM && !!sizeM, 'css: front-page.css defines --fb-edge, --fb-gap and --fb-size for phones');
  ok(/#frontShareButton\{[^}]*right:var\(--fb-edge\)[^}]*width:var\(--fb-size\)[^}]*height:var\(--fb-size\)/s.test(pageCss), 'css: the share button uses the shared edge and size on phones');
  ok([waCss, formsCss].every(c => /width:var\(--fb-size\);\s*height:var\(--fb-size\);/.test(c)), 'css: the WhatsApp and join buttons use the shared size on phones');
  if (gapM && sizeM) {
    const gap = +gapM[1], max = +sizeM[1], vwPct = +sizeM[2], minus = +sizeM[3];
    let widest = 0, worstAt = 0, tooSmall = 0;
    for (let w = 320; w <= 700; w++) {
      const size = Math.min(max, w * vwPct / 100 - minus), edgePx = Math.max(5, w * 0.05);
      const group = edgePx + 3 * size + 2 * gap;
      if (group / w > widest) { widest = group / w; worstAt = w; }
      if (size < 44) tooSmall++;
    }
    ok(widest <= 0.5, 'phones 320-700px: the three-button group never takes more than half the screen', (widest * 100).toFixed(1) + '% at ' + worstAt + 'px');
    ok(tooSmall === 0, 'phones 320-700px: every button stays at least 44px (a comfortable tap target)');
  }
  ok(['width:60px', 'height:60px', 'padding:8px', 'border-radius:8px', 'color:#5eead4', 'width:78%', 'height:78%'].every(t => waCss.includes(t) && formsCss.includes(t)), 'css: same size, padding, radius, icon size and colours as the join button');
  ok(/bottom:var\(--fb-lift,0px\);/.test(waCss) && /bottom:clamp\(110px,20vw,25%\)/.test(waCss), 'css: same bottom offsets as the others (wide: lifted above the bottom waves by --fb-lift; phones unchanged)');
  const fpCss = fs.readFileSync(new URL('./css/front-page.css', import.meta.url), 'utf8'), ffCss = fs.readFileSync(new URL('./css/front-forms.css', import.meta.url), 'utf8');
  ok(/#frontShareButton\{[^}]*bottom:var\(--fb-lift,0px\)/.test(fpCss) && /#frontFormsButton\{[^}]*bottom:var\(--fb-lift,0px\)/.test(ffCss), 'css: share and join buttons use the same --fb-lift');
  ok(/@media \(min-width:701px\)\{\s*#frontPage\{--fb-lift:calc\(var\(--front-wave-h\) - 8px\);\}/.test(fpCss) && /height:var\(--front-wave-h,10dvh\)/.test(fpCss), 'css: --fb-lift follows the wave band height on wide screens only');
  ok(/bottom:calc\(var\(--fb-lift,0px\) \+ 76px\)/.test(fpCss), 'css: the share popover follows the lifted share button');
  ok(['#d9fff6', '#7ef0dc', '#2fc4b2'].every(c => index.split(c).length - 1 >= 2), 'icon uses the same teal gradient stops as the join icon');
  ok(/-webkit-touch-callout:none/.test(waCss) && /user-select:none/.test(waCss) && /#frontWhatsappButton\.is-armed\{/.test(waCss) && /touch-action:manipulation/.test(waCss), 'css: no callout / selection while pressed, hold cue exists');
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
