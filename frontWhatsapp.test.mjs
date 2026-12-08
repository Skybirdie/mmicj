/* WhatsApp button press-and-hold share tests (front end): node frontWhatsapp.test.mjs */
import fs from 'fs';
import vm from 'vm';
const SRC = fs.readFileSync(new URL('./js/frontWhatsapp.js', import.meta.url).pathname, 'utf8');
let fails = 0;
const ok = (c, m) => { if (!c) { console.log('FAIL', m); fails++; } else console.log('ok  ', m); };

/* a small fake page: controllable clock and timers, a button that records its listeners */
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
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(t, f, cap) { (this.listeners[t] = this.listeners[t] || []).push({ f, cap: !!cap }); },
    appendChild(c) { return c; }, remove() {}, select() {}, setSelectionRange() {}
  });
  const button = mkEl();
  /* dispatch like the browser: every listener gets the same event object */
  const fire = (type, init = {}) => {
    const e = { type, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...init };
    (button.listeners[type] || []).forEach(l => l.f(e));
    return e;
  };
  const made = [];
  const calls = { share: [], copy: [], execCopy: 0, vibrate: 0 };
  const navigator = {};
  if (opts.share !== false) {
    navigator.share = d => { calls.share.push(d); return opts.shareResult ? opts.shareResult() : Promise.resolve(); };
  }
  if (opts.clipboard !== false) {
    navigator.clipboard = { writeText: t => { calls.copy.push(t); return opts.clipboardFails ? Promise.reject(new Error('denied')) : Promise.resolve(); } };
  }
  navigator.vibrate = () => { calls.vibrate++; };
  const feedbackEls = {};
  const doc = {
    readyState: 'complete',
    getElementById: id => id === 'frontWhatsappButton' && !opts.noButton ? button : (feedbackEls[id] || null),
    createElement(tag) { const e = mkEl(); e.tag = tag; made.push(e); return e; },
    addEventListener() {},
    execCommand() { calls.execCopy++; return true; },
    body: { appendChild(c) { if (c.id) feedbackEls[c.id] = c; return c; } }
  };
  doc.execCommand = () => { calls.execCopy++; return true; };
  const win = {
    document: doc, navigator, Date: { now: () => now }, console,
    location: { origin: opts.origin === undefined ? 'https://mmicj.com' : opts.origin },
    setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, requestAnimationFrame: f => f()
  };
  win.window = win; vm.createContext(win);
  vm.runInContext(SRC, win);
  const flush = () => new Promise(r => setTimeout(r, 0));
  return { win, button, fire, advance, calls, feedbackEls, flush, made };
}

const touch = (id = 1) => ({ pointerId: id, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 100 });
const mouse = (id = 1) => ({ pointerId: id, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 100, clientY: 100 });
const EXPECT = { title: 'Join our WhatsApp group', text: 'Join our WhatsApp group', url: 'https://mmicj.com/whatsapp' };

{ /* a normal tap does nothing of ours */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(120);
  e.fire('pointerup', touch());
  const click = e.fire('click');
  ok(e.calls.share.length === 0 && e.calls.copy.length === 0, 'tap: nothing is shared or copied');
  ok(!click.defaultPrevented && !click.stopped, 'tap: the click is left alone, so the link opens the group');
  ok(!e.button.classList.contains('is-armed'), 'tap: no hold cue');
}
{ /* hold then release: share sheet with the /whatsapp link */
  const e = env();
  e.fire('pointerdown', touch());
  e.advance(300);
  ok(!e.button.classList.contains('is-armed'), 'hold: not armed before the hold time');
  e.advance(300);
  ok(e.button.classList.contains('is-armed') && e.calls.vibrate === 1, 'hold: armed (cue + buzz) after the hold time');
  ok(e.calls.share.length === 0, 'hold: nothing is shared until the finger lifts');
  const up = e.fire('pointerup', touch());
  ok(e.calls.share.length === 1 && JSON.stringify(e.calls.share[0]) === JSON.stringify(EXPECT), 'release: share sheet opens with title, text and the /whatsapp link');
  ok(up.defaultPrevented, 'release: pointerup default prevented');
  ok(!e.button.classList.contains('is-armed'), 'release: the cue is cleared');
  const click = e.fire('click');
  ok(click.defaultPrevented && click.stopped, 'release: the click that follows is swallowed (the group does not also open)');
  e.advance(800);
  const click2 = e.fire('click');
  ok(!click2.defaultPrevented, 'later: a normal tap is not blocked');
}
{ /* the link follows the host the app was opened from */
  const e = env({ origin: 'https://abc.workers.dev' });
  e.fire('pointerdown', touch()); e.advance(600); e.fire('pointerup', touch());
  ok(e.calls.share[0].url === 'https://abc.workers.dev/whatsapp', 'link follows the address the app was opened from');
  ok(e.win.FrontWhatsapp.url() === 'https://abc.workers.dev/whatsapp', 'FrontWhatsapp.url() agrees');
}
{ /* moving away cancels */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(200);
  e.fire('pointermove', { ...touch(), clientX: 100, clientY: 140 });
  e.advance(600); e.fire('pointerup', touch());
  ok(e.calls.share.length === 0 && !e.button.classList.contains('is-armed'), 'moving more than the tolerance cancels the hold');
}
{ /* small drift is fine */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(200);
  e.fire('pointermove', { ...touch(), clientX: 104, clientY: 103 });
  e.advance(500); e.fire('pointerup', touch());
  ok(e.calls.share.length === 1, 'a small drift during the hold still shares');
}
{ /* move away after it is armed */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(600);
  e.fire('pointermove', { ...touch(), clientX: 200, clientY: 100 });
  e.fire('pointerup', touch());
  ok(e.calls.share.length === 0 && !e.button.classList.contains('is-armed'), 'dragging away after the cue appeared cancels it');
}
{ /* pointercancel, mouse leaving */
  const e = env();
  e.fire('pointerdown', touch()); e.advance(600); e.fire('pointercancel', touch()); e.fire('pointerup', touch());
  ok(e.calls.share.length === 0, 'pointercancel cancels');
  const m = env();
  m.fire('pointerdown', mouse()); m.advance(300); m.fire('pointerleave', mouse()); m.advance(600); m.fire('pointerup', mouse());
  ok(m.calls.share.length === 0, 'a mouse that leaves the button cancels');
  const t = env();
  t.fire('pointerdown', touch()); t.advance(300); t.fire('pointerleave', touch()); t.advance(300); t.fire('pointerup', touch());
  ok(t.calls.share.length === 1, 'a finger is not cancelled by pointerleave (its events are captured)');
}
{ /* mouse hold works; right button and second finger do not start one */
  const e = env();
  e.fire('pointerdown', mouse()); e.advance(600); e.fire('pointerup', mouse());
  ok(e.calls.share.length === 1, 'mouse: press and hold shares');
  const r = env();
  r.fire('pointerdown', { ...mouse(), button: 2 }); r.advance(700); r.fire('pointerup', { ...mouse(), button: 2 });
  ok(r.calls.share.length === 0, 'right mouse button never starts a hold');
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
{ /* no share sheet: copy + the same confirmation picture */
  const e = env({ share: false });
  e.fire('pointerdown', touch()); e.advance(600); e.fire('pointerup', touch());
  await e.flush();
  ok(e.calls.copy.length === 1 && e.calls.copy[0] === EXPECT.url, 'no share sheet: the /whatsapp link is copied');
  const fb = e.feedbackEls.frontShareCopiedFeedback;
  ok(fb && fb.classList.contains('visible') && fb.src === 'assets/link-copied.gif', 'no share sheet: the link-copied picture is shown');
  e.advance(1200);
  ok(!fb.classList.contains('visible'), 'the picture fades after about a second');
}
{ /* clipboard blocked: legacy copy */
  const e = env({ share: false, clipboardFails: true });
  e.fire('pointerdown', touch()); e.advance(600); e.fire('pointerup', touch());
  await e.flush();
  ok(e.calls.execCopy === 1 && e.feedbackEls.frontShareCopiedFeedback, 'clipboard blocked: falls back to the old copy command and still confirms');
}
{ /* share sheet closed vs failed */
  const closed = env({ shareResult: () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) });
  closed.fire('pointerdown', touch()); closed.advance(600); closed.fire('pointerup', touch());
  await closed.flush();
  ok(closed.calls.copy.length === 0, 'share sheet dismissed: nothing is copied');
  const failed = env({ shareResult: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) });
  failed.fire('pointerdown', touch()); failed.advance(600); failed.fire('pointerup', touch());
  await failed.flush();
  ok(failed.calls.copy.length === 1, 'share sheet refused: the link is copied instead');
}
{ /* keyboard */
  const e = env();
  const plain = e.fire('keydown', { key: 'Enter', shiftKey: false });
  ok(e.calls.share.length === 0 && !plain.defaultPrevented, 'Enter alone: the link opens as normal');
  const shifted = e.fire('keydown', { key: 'Enter', shiftKey: true });
  ok(e.calls.share.length === 1 && shifted.defaultPrevented, 'Shift+Enter shares');
}
{ /* not an http(s) page, or no button */
  const f = env({ origin: 'null' });
  f.fire('pointerdown', touch()); f.advance(600); f.fire('pointerup', touch());
  ok(f.calls.share.length === 0 && f.calls.copy.length === 0, 'an address with no usable origin shares nothing');
  const n = env({ noButton: true });
  ok(typeof n.win.FrontWhatsapp.share === 'function', 'no button on the page: the script loads quietly');
}
{ /* binds once */
  const e = env();
  const before = Object.values(e.button.listeners).reduce((a, l) => a + l.length, 0);
  vm.runInContext(SRC, e.win);
  const after = Object.values(e.button.listeners).reduce((a, l) => a + l.length, 0);
  ok(before === after && e.button.dataset.waBound === 'true', 'running the script twice does not bind twice');
}
{ /* the page wires it up */
  const index = fs.readFileSync(new URL('./index.html', import.meta.url).pathname, 'utf8');
  const css = fs.readFileSync(new URL('./css/front-whatsapp.css', import.meta.url).pathname, 'utf8');
  ok(/<script src="js\/frontWhatsapp\.js\?v=\w+"><\/script>/.test(index), 'index.html loads js/frontWhatsapp.js');
  ok(index.indexOf('<script src="js/frontWhatsapp.js') > index.indexOf('id="frontWhatsappButton"'), 'the script is loaded after the button markup');
  ok(/-webkit-touch-callout:none/.test(css) && /user-select:none/.test(css) && /#frontWhatsappButton\.is-armed\{/.test(css), 'css: no callout / selection, and the hold cue exists');
  ok(/touch-action:manipulation/.test(css), 'css: touch-action unchanged');
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
