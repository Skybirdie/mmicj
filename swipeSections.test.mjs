/* Swipe between sections (js/swipeSections.js).   Run: node swipeSections.test.mjs
   1. wiring: script tag after appSwitcher.js, Settings > Navigation row, versions bumped, nothing else touched
   2. the real js/swipeSections.js runs against a small fake browser: right-to-left = next, left-to-right = back,
      no wrap-around, and every "never switch" case (open item, fullscreen, dialogs, edges, scrollers, ...) */
import fs from 'fs';
import vm from 'vm';
const P=f=>decodeURIComponent(new URL(f,import.meta.url).pathname);
const rd=f=>fs.readFileSync(P(f),'utf8');
const SW=rd('./js/swipeSections.js'),SET=rd('./js/settingsPanel.js'),INDEX=rd('./index.html'),SWITCH=rd('./js/appSwitcher.js');
let fails=0;const ok=(c,m)=>{if(!c){console.log('FAIL',m);fails++}else console.log('ok  ',m)};

/* ---------- wiring ---------- */
ok(/js\/appSwitcher\.js\?v=1\.1\.3"><\/script>\s*<script src="js\/swipeSections\.js\?v=1\.1\.0"/.test(INDEX),'index.html loads swipeSections.js right after appSwitcher.js');
ok(/js\/settingsPanel\.js\?v=1\.1\.0/.test(INDEX),'settingsPanel.js version bumped (browsers fetch the new copy)');
ok(/id="srSwipeGroup"[^>]*hidden>[\s\S]{0,200}Navigation[\s\S]{0,200}id="srSettingSwipe" type="checkbox"/.test(SET),'Settings has a Navigation group with a "Swipe between sections" checkbox, hidden until swipe is supported');
ok(/SwipeSections\.setEnabled\(root\.querySelector\("#srSettingSwipe"\)\.checked\)/.test(SET),'the checkbox switches the feature on and off');
ok(/SwipeSections\.supported/.test(SET)&&/#srSwipeGroup"\)\.hidden=!swipeOk/.test(SET),'the group only shows on devices with a touch screen');
const ignoreBlock=(SW.match(/IGNORE_START_SELECTOR = \[([\s\S]*?)\]\.join\(","\)/)||[])[1]||'';
ok(ignoreBlock.includes('.front-media-content')&&!/viewer(Area|Background)/.test(ignoreBlock),'the Books landing (drawn inside #viewerArea / #viewerBackground) is not an ignored start area');
ok(/READER_SURFACE_IDS = \["viewerBackground", "viewerArea"\]/.test(SW),'only those two ids are exempt from the touch-action:none rule');
ok(/<img src="assets\/books-hero\.gif" alt="" class="viewerLibraryLogo" onerror="this\.onerror=null;this\.src='assets\/logo\.png'">/.test(INDEX),'Books landing hero (#viewerLibrary .viewerLibraryLogo) uses assets/books-hero.gif, falling back to the logo if the file is missing');
ok(/<img src="assets\/videos-hero\.gif" alt="" class="video-landing-hero-logo" onerror="this\.onerror=null;this\.src='assets\/logo\.png'">/.test(INDEX),'Videos landing hero (#videoLanding .video-landing-hero-logo) uses assets/videos-hero.gif, falling back to the logo');
ok(/<img src="assets\/imagesGraphics-hero\.gif" alt="" class="slideshow-landing-logo" onerror="this\.onerror=null;this\.src='assets\/logo\.png'">/.test(INDEX),'Images/Graphics landing hero (#slideshowLanding .slideshow-landing-logo) uses assets/imagesGraphics-hero.gif, falling back to the logo');
ok(!/swipe|animate/i.test(SWITCH),'appSwitcher.js knows nothing about swiping or the slide (buttons stay instant)');
ok(/const SLIDE_MS = 260;/.test(SW)&&/requestAnimationFrame\(\(\) => slideIn\(target, dx\)\)/.test(SW),'the slide starts on a later frame than AppSwitcher.show() queued');
ok(!/preventDefault|stopPropagation|stopImmediatePropagation/.test(SW.replace(/\/\*[\s\S]*?\*\//g,'')),'the module never calls preventDefault / stopPropagation (all other gestures behave as before)');
ok((SW.match(/passive: true/g)||[]).length===1&&/capture: true, passive: true/.test(SW),'every touch listener is passive');
ok(!/fetch\(|sendBeacon|XMLHttpRequest|analytics/.test(SW),'no network or analytics calls');
ok((SW.replace(/\/\*[\s\S]*?\*\//g,'').match(/AppSwitcher\.show\(/g)||[]).length===1,'the only thing it changes is AppSwitcher.show(), the call the section buttons make');
ok(/return \{[\s\S]*?\bshow,\s*current: \(\) => current/.test(SWITCH),'appSwitcher.js still exposes show() and current() (it is not modified)');
ok(JSON.stringify([...SW.matchAll(/ORDER = (\[[^\]]*\])/g)].map(m=>m[1]))===JSON.stringify(['["front", "reader", "video", "slideshow"]']),'order is Front Page, Books, Videos, Images/Graphics');
ok(/front:\s*\{ rootId: "frontPage" \}[\s\S]*reader:[\s\S]*video:[\s\S]*slideshow:/.test(SWITCH),'those four ids are the sections AppSwitcher knows');

/* ---------- a fake browser ---------- */
function makeEnv(o){
  o=o||{};
  const L={};
  const store={};
  let clock=1000000;
  const sb={
    navigator:{maxTouchPoints:o.noTouch?0:5},
    innerWidth:390,
    console:{warn(){}, log(){}},
    Date:{now:()=>clock},
    Array,String,Number,Math,Object,
    localStorage:{getItem:k=>(k in store?store[k]:null),setItem:(k,v)=>{store[k]=String(v)}},
    getSelection:()=>({isCollapsed:true}),
    getComputedStyle:e=>Object.assign({touchAction:'auto',overflowX:'visible',visibility:'visible',display:'block',opacity:'1'},e&&e.style||{}),
  };
  if(!o.noTouch) sb.ontouchstart=null;
  if(o.stored!==undefined) store['mmicj_swipe_sections']=o.stored;
  sb.window=sb;
  const env={sb,store,L,shows:[],state:{current:'front'},overlay:false,modals:[],frontMedia:[],fullscreen:null,
    advance:ms=>{clock+=ms}};
  sb.document={
    addEventListener:(t,f,opt)=>{(L[t]=L[t]||[]).push({f,opt})},
    querySelector:sel=>(sel.includes('.sr-settings-panel.visible')&&env.overlay)?{}:null,
    querySelectorAll:sel=>sel.includes('aria-modal')?env.modals:sel.includes('#frontPage audio')?env.frontMedia:[],
    get fullscreenElement(){return env.fullscreen}
  };
  env.log=[];env.raf=[];env.reduced=false;env.roots={};
  for(const [sec,id] of Object.entries({front:'frontPage',reader:'app',video:'videoSection',slideshow:'slideshowSection'})){
    env.roots[id]={calls:[],animate(k,opt){if(env.animateThrows)throw new Error('boom');this.calls.push({k,opt})}};
  }
  sb.requestAnimationFrame=f=>{env.log.push('raf');env.raf.push(f)};
  env.flush=()=>{const l=env.raf.splice(0);l.forEach(f=>f())};
  sb.matchMedia=q=>({matches:env.reduced});
  sb.document.getElementById=id=>env.roots[id]||null;
  sb.AppSwitcher={show:id=>{env.log.push('show:'+id);env.shows.push(id);env.state.current=id},current:()=>env.state.current};
  env.reader={open:false};env.video={cur:null};env.slide={cur:null};
  sb.Reader={isOpen:()=>env.reader.open};
  sb.VideoViewer={getCurrentVideo:()=>env.video.cur};
  sb.SlideshowViewer={getCurrent:()=>env.slide.cur};
  vm.createContext(sb);
  vm.runInContext(SW,sb);
  env.api=sb.SwipeSections;
  return env;
}
const el=(o)=>{o=o||{};const e={nodeType:1,id:o.id||'',parentElement:o.parent||null,scrollWidth:o.sw||0,clientWidth:o.cw||0,scrollLeft:o.sl||0,style:o.style||{},hidden:false,
  getClientRects:()=>[1],closest:()=>o.ignored?e:null};return e};
const fire=(env,t,ev)=>{(env.L[t]||[]).forEach(x=>x.f(ev))};
/* one finger: drags from (x0,y0) to (x1,y1) taking ms */
function swipe(env,a){
  a=Object.assign({target:el(),x0:300,y0:400,x1:120,y1:410,ms:200,fingers:1},a);
  const pt=(x,y)=>({clientX:x,clientY:y});
  const touches=[pt(a.x0,a.y0)];if(a.fingers>1)touches.push(pt(a.x0+50,a.y0));
  fire(env,'touchstart',{target:a.target,touches,changedTouches:touches});
  const mid=pt((a.x0+a.x1)/2,(a.y0+a.y1)/2);
  fire(env,'touchmove',{target:a.target,touches:a.fingers>1?[mid,pt(mid.clientX+50,mid.clientY)]:[mid],changedTouches:[mid]});
  if(a.beforeEnd)a.beforeEnd();
  env.advance(a.ms);
  const end=pt(a.x1,a.y1);
  fire(env,'touchend',{target:a.target,touches:[],changedTouches:[end]});
}
const gone=env=>{env.advance(5000)};   /* past the cooldown */

/* ---------- pure decisions ---------- */
{
  const d=(dx,dy,ms,w)=>makeEnv().api.decide(dx,dy,ms,w===undefined?390:w);
  ok(d(-180,10,200)===1,'finger moves right-to-left => +1 (next section)');
  ok(d(180,10,200)===-1,'finger moves left-to-right => -1 (previous section)');
  ok(d(-60,0,150)===0,'a short drag (60px) is not a swipe');
  ok(d(-100,0,150)===1&&d(-86,0,150)===1&&d(-85,0,150)===0,'on a 390px phone the distance needed is 22% of the width (86px)');
  ok(d(-170,0,150,1200)===1&&d(-159,0,150,1200)===0,'on a wide screen the distance needed is capped at 160px');
  ok(d(-200,150,200)===0&&d(-200,100,200)===1&&d(-200,101,200)===0,'sideways travel must be at least twice the vertical travel');
  ok(d(-200,0,701)===0&&d(-200,0,700)===1,'slower than 700ms is not a swipe');
  ok(d(0,0,100)===0,'no movement is not a swipe');
}
{
  const s=makeEnv().api.step;
  ok(s('front',1)==='reader'&&s('reader',1)==='video'&&s('video',1)==='slideshow'&&s('slideshow',1)===null,'forward order: Front, Books, Videos, Images/Graphics, then nothing (no wrap-around)');
  ok(s('slideshow',-1)==='video'&&s('video',-1)==='reader'&&s('reader',-1)==='front'&&s('front',-1)===null,'backward order is the reverse, and nothing before the Front Page');
  ok(s('nonsense',1)===null&&s('front',0)===null,'unknown section / no direction does nothing');
}

/* ---------- swiping in the fake browser ---------- */
{
  const e=makeEnv();
  swipe(e,{});gone(e);
  swipe(e,{});gone(e);
  swipe(e,{});gone(e);
  ok(JSON.stringify(e.shows)==='["reader","video","slideshow"]','three right-to-left swipes walk Front Page > Books > Videos > Images/Graphics');
  swipe(e,{});gone(e);
  ok(e.shows.length===3,'a fourth right-to-left swipe at the last section does nothing');
  swipe(e,{x0:100,x1:300});gone(e);swipe(e,{x0:100,x1:300});gone(e);swipe(e,{x0:100,x1:300});gone(e);
  ok(JSON.stringify(e.shows.slice(3))==='["video","reader","front"]','left-to-right swipes walk back to the Front Page');
  swipe(e,{x0:100,x1:300});gone(e);
  ok(e.shows.length===6,'a left-to-right swipe on the Front Page does nothing');
}
{
  const e=makeEnv();
  swipe(e,{});swipe(e,{});
  ok(e.shows.length===1,'a second swipe right after a switch is ignored (cooldown)');
  e.advance(700);swipe(e,{});
  ok(e.shows.length===2,'...but works once the cooldown has passed');
}

/* ---------- never switch ---------- */
function never(name,setup,args){
  const e=makeEnv(setup&&setup.env);
  if(setup&&setup.state)e.state.current=setup.state;
  if(setup&&setup.apply)setup.apply(e);
  swipe(e,Object.assign({},args,{target:(args&&args.target)||(setup&&setup.target)||el()}));
  ok(e.shows.length===0,name);
}
never('a book is open in the Reader: swipe ignored',{state:'reader',apply:e=>{e.reader.open=true}});
never('a video is open in the Video viewer: swipe ignored',{state:'video',apply:e=>{e.video.cur={id:1}}});
never('a slideshow is open in the Slideshow viewer: swipe ignored',{state:'slideshow',apply:e=>{e.slide.cur={id:1}}},{x0:100,x1:300});
never('browser fullscreen: swipe ignored',{apply:e=>{e.fullscreen={}}});
never('Settings is open: swipe ignored',{apply:e=>{e.overlay=true}});
never('a visible modal dialog is open: swipe ignored',{apply:e=>{e.modals=[{hidden:false,getClientRects:()=>[1]}]}});
{
  const e=makeEnv();e.modals=[{hidden:true,getClientRects:()=>[1]},{hidden:false,getClientRects:()=>[]},{hidden:false,style:{visibility:'hidden'},getClientRects:()=>[1]}];
  swipe(e,{});
  ok(e.shows.length===1,'hidden / invisible dialogs left in the page do not block swiping');
}
never('Front Page HTML5 media is playing: swipe ignored',{apply:e=>{e.frontMedia=[{paused:false,ended:false}]}});
{
  const e=makeEnv();e.frontMedia=[{paused:true,ended:false},{paused:false,ended:true}];swipe(e,{});
  ok(e.shows.length===1,'paused or finished Front Page media does not block swiping');
}
never('Share Mode page: swipe ignored',{apply:e=>{e.sb.ShareManager={isShareMode:()=>true}}});
never('unknown current section: swipe ignored',{state:'somewhere-else'});
never('a viewer that is missing counts as open (fail closed)',{state:'video',apply:e=>{delete e.sb.VideoViewer}});
never('touch begins at the left screen edge (browser back gesture): ignored',{},{x0:10,x1:200});
never('touch begins at the right screen edge: ignored',{},{x0:385,x1:100});
never('touch begins on a slider / text field / video / media panel: ignored',{target:el({ignored:true})});
const shelf=o=>el({parent:el(Object.assign({style:{overflowX:'auto'},sw:900,cw:390},o))});
never('touch begins on a shelf that is mid-scroll: ignored (the shelf wins, either direction)',{target:shelf({sl:200})});
never('touch begins on a shelf at its start, swiping the way the shelf scrolls: ignored',{target:shelf({sl:0})});          /* finger right-to-left */
never('touch begins on a shelf at its end, swiping the way the shelf scrolls back: ignored',{target:shelf({sl:510})},{x0:100,x1:300});
{
  const e=makeEnv();e.state.current='reader';swipe(e,{target:shelf({sl:0}),x0:100,x1:300});
  ok(JSON.stringify(e.shows)==='["front"]','a shelf already at its start: swiping back (left-to-right) moves to the previous section');
  const e2=makeEnv();e2.state.current='reader';swipe(e2,{target:shelf({sl:510})});
  ok(JSON.stringify(e2.shows)==='["video"]','a shelf already at its end: swiping on (right-to-left) moves to the next section');
  const e3=makeEnv();e3.state.current='reader';const s3=shelf({sl:0});
  swipe(e3,{target:s3,x0:100,x1:300,beforeEnd:()=>{s3.parentElement.scrollLeft=40}});
  ok(e3.shows.length===0,'a shelf that moved during the drag: no section change');
  const e4=makeEnv();e4.state.current='reader';
  swipe(e4,{target:el({parent:el({style:{overflowX:'auto'},sw:390,cw:390})})});
  ok(JSON.stringify(e4.shows)==='["video"]','an overflow:auto box with nothing to scroll sideways does not block swiping');
}
/* the Books landing as the real CSS draws it: #viewerBackground and #viewerArea are touch-action:none, the cards sit in a sideways shelf */
{
  const bg=el({id:'viewerBackground',style:{touchAction:'none'}}),area=el({id:'viewerArea',parent:bg,style:{touchAction:'none'}});
  const hero=el({parent:area}),cards=el({parent:el({parent:area,style:{overflowX:'auto'},sw:1400,cw:390})});
  const e=makeEnv();e.state.current='reader';
  swipe(e,{target:hero});gone(e);
  ok(JSON.stringify(e.shows)==='["video"]','Books landing: swiping on the logo / heading area moves to Videos');
  e.state.current='reader';swipe(e,{target:hero,x0:100,x1:300});gone(e);
  ok(JSON.stringify(e.shows)==='["video","front"]','Books landing: swiping back moves to the Front Page');
  const e2=makeEnv();e2.state.current='reader';swipe(e2,{target:cards});
  ok(e2.shows.length===0,'Books landing: dragging the book shelf still scrolls the shelf');
  const other=el({id:'someWidget',parent:area,style:{touchAction:'none'}});
  const e3=makeEnv();e3.state.current='reader';swipe(e3,{target:other});
  ok(e3.shows.length===0,'any other touch-action:none element on the landing still keeps its own gestures');
}
never('touch begins inside something that owns its gestures (touch-action:none): ignored',{target:el({parent:el({parent:el({style:{touchAction:'none'}})})})});
never('two fingers: ignored',{},{fingers:2});
never('mostly vertical drag: ignored',{},{x0:300,x1:200,y0:200,y1:420});
never('too short a drag: ignored',{},{x0:300,x1:260});
never('too slow a drag: ignored',{},{ms:1200});
{
  const e=makeEnv();e.state.current='reader';
  swipe(e,{beforeEnd:()=>{e.reader.open=true}});
  ok(e.shows.length===0,'a book opened while the finger was down: swipe ignored');
}
{
  const e=makeEnv();e.sb.getSelection=()=>({isCollapsed:false,toString:()=>'some words'});
  swipe(e,{});
  ok(e.shows.length===0,'text is being selected: swipe ignored');
}
{
  const e=makeEnv();
  fire(e,'touchstart',{target:el(),touches:[{clientX:300,clientY:400}],changedTouches:[]});
  fire(e,'touchcancel',{});
  e.advance(100);
  fire(e,'touchend',{target:el(),touches:[],changedTouches:[{clientX:100,clientY:400}]});
  ok(e.shows.length===0,'a cancelled touch never switches');
}

/* ---------- the slide ---------- */
{
  const e=makeEnv();swipe(e,{});
  ok(JSON.stringify(e.log)==='["show:reader","raf"]','the slide is scheduled after the section switch, on a later frame (so show()\'s own re-measure runs first)');
  ok(e.roots.app.calls.length===0,'nothing moves before that frame');
  e.flush();
  const c=e.roots.app.calls;
  ok(c.length===1&&c[0].opt.duration===260,'the Books section (#app) is animated once, for 260ms');
  ok(c[0].k[0].transform==='translateX(22%)'&&c[0].k[1].transform==='translateX(0)'&&c[0].k[0].opacity<1&&c[0].k[1].opacity===1,'right-to-left swipe: the new section slides in from the right, fading in');
  ok(e.roots.frontPage.calls.length===0,'the section that was left is not animated');
  gone(e);swipe(e,{x0:100,x1:300});e.flush();
  ok(e.roots.frontPage.calls.length===1&&e.roots.frontPage.calls[0].k[0].transform==='translateX(-22%)','left-to-right swipe: the Front Page slides in from the left');
  const f=makeEnv();swipe(f,{});gone(f);swipe(f,{});gone(f);swipe(f,{});f.flush();
  ok(f.roots.videoSection.calls.length===1&&f.roots.slideshowSection.calls.length===1,'each section that appears gets its own slide (Videos, Images/Graphics)');
}
{
  const e=makeEnv();e.reduced=true;swipe(e,{});e.flush();
  ok(e.shows.length===1&&e.roots.app.calls.length===0,'"reduce motion" on the device: the section changes with no slide');
  const e2=makeEnv();e2.animateThrows=true;swipe(e2,{});
  let threw=false;try{e2.flush()}catch(x){threw=true}
  ok(e2.shows.length===1&&!threw,'if the animation fails, the section still changed and nothing throws');
  const e3=makeEnv();delete e3.roots.app;swipe(e3,{});let t3=false;try{e3.flush()}catch(x){t3=true}
  ok(e3.shows.length===1&&!t3,'a missing section element: no slide, no error');
  const e4=makeEnv();e4.sb.document.fullscreenElement;e4.fullscreen={};swipe(e4,{});
  ok(e4.log.length===0&&e4.raf.length===0,'a swipe that is ignored schedules nothing');
}

/* ---------- on/off ---------- */
{
  const e=makeEnv();e.api.setEnabled(false);swipe(e,{});
  ok(e.shows.length===0&&e.store.mmicj_swipe_sections==='off'&&e.api.isEnabled()===false,'switched off in Settings: no swipe, and the choice is saved');
  gone(e);e.api.setEnabled(true);swipe(e,{});
  ok(e.shows.length===1&&e.store.mmicj_swipe_sections==='on','switched back on: works again');
  const e2=makeEnv({stored:'off'});swipe(e2,{});
  ok(e2.shows.length===0&&e2.api.isEnabled()===false,'a saved "off" is respected after a reload');
  ok(makeEnv().api.isEnabled()===true,'on by default');
}
{
  const e=makeEnv({noTouch:true});
  ok(e.api.supported===false&&Object.keys(e.L).length===0,'a device without a touch screen: no listeners at all, and Settings hides the row');
}

console.log(fails?('\n'+fails+' FAILED'):'\nall passed');
process.exit(fails?1:0);
