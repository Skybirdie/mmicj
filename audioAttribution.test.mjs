/* Music attribution (js/audioAttribution.js).   Run: node audioAttribution.test.mjs
   (the worker part needs worker.mjs, a copy of worker.js, like the other worker-*.test.mjs files)
   1. wiring: scripts/css loaded, viewers hooked, versions bumped
   2. the credit field survives ContentContract + GlideContract, and is absent when empty
   3. preview(): first few words with an ellipsis
   4. worker: the field is carried through a publish, and records WITHOUT it are not rewritten */
import fs from 'fs';
import vm from 'vm';
const P=f=>decodeURIComponent(new URL(f,import.meta.url).pathname);
const rd=f=>fs.readFileSync(P(f),'utf8');
let fails=0;const ok=(c,m)=>{if(!c){console.log('FAIL',m);fails++}else console.log('ok  ',m)};

/* ---------- 1. wiring ---------- */
const INDEX=rd('./index.html'),SLIDE=rd('./js/slideshowViewer.js'),FRONT=rd('./js/frontMediaRenderer.js');
ok(/css\/audio-attribution\.css\?v=/.test(INDEX)&&/js\/audioAttribution\.js\?v=/.test(INDEX),'index.html loads the attribution css and js');
ok(/AudioAttribution\.show\(root/.test(SLIDE)&&/AudioAttribution\.hide\(root/.test(SLIDE),'the slideshow viewer shows and hides it');
ok(/audio\?\.addEventListener\("playing"/.test(SLIDE)&&/musicAudio\.addEventListener\("playing"/.test(SLIDE),'shown only when the original track or a library track is actually playing');
ok(/function stopAudio\(\)\{\s*hideAttribution\(\)/.test(SLIDE),'removed whenever audio stops');
ok(/AudioAttribution\.closeIfOpen\(root\)/.test(SLIDE),'Escape closes the credit box before the viewer');
ok(/AudioAttribution\.show\(area,credit/.test(FRONT),'the Front Page centerpiece shows it too');
ok(/attribution: String\(attribution\)\.trim\(\)/.test(SLIDE),'music manifest entries may carry an attribution');

/* ---------- 2. contracts ---------- */
const win={};win.window=win;win.console=console;
vm.createContext(win);
for(const f of['./js/contentContract.js','./js/glideContract.js'])vm.runInContext(rd(f),win,{filename:f});
const base={id:'a1',type:'slideshow',title:'T',media:['x.jpg','y.jpg'],audio:'a.mp3',category:'c',date:'202609020901'};
const cc=o=>win.ContentContract.normalize(Object.assign({},base,o));
ok(cc({audioAttribution:'  "Song" by Me\nCC BY  '}).audioAttribution==='"Song" by Me\nCC BY','ContentContract keeps the credit (trimmed, line breaks kept)');
ok(cc({audio:{url:'a.mp3',attribution:'From object'}}).audioAttribution==='From object','ContentContract accepts audio:{url,attribution}');
ok(!('audioAttribution' in cc({})),'ContentContract: no field at all when there is no credit');
ok(!('audioAttribution' in cc({audioAttribution:'   '})),'ContentContract: whitespace-only credit is dropped');
const gcFn=win.GlideContract&&(win.GlideContract.normalize||win.GlideContract.normalizeItem||win.GlideContract.normalizeContent);
if(gcFn){const g=gcFn(Object.assign({},base,{audioAttribution:'G credit'}),0);ok(g&&g.audioAttribution==='G credit','GlideContract keeps the credit');
 const g2=gcFn(base,0);ok(g2&&!('audioAttribution' in g2),'GlideContract: no field when empty');}
else console.log('skip GlideContract (no normalize export found)');

/* ---------- 3. preview() ---------- */
const w2={document:{addEventListener(){},removeEventListener(){}}};w2.window=w2;vm.createContext(w2);
vm.runInContext(rd('./js/audioAttribution.js'),w2);
const pv=w2.AudioAttribution.preview;
ok(pv('One two three four')==='One two three four','4 words or fewer: shown whole');
ok(pv('"Harp Strum" by freesound_community, CC BY 4.0')==='"Harp Strum" by freesound_community,\u2026','more than 4 words: first four plus an ellipsis');
ok(pv('  a\n b \n c d e ')==='a b c d\u2026','whitespace and line breaks are collapsed in the preview');
ok(pv('')===''&&pv(null)==='','empty -> empty');

/* ---------- 3b. markup from the portal's attribution box ---------- */
const AA=w2.AudioAttribution;
const M='<b>Music:</b> H<sub>2</sub>O &amp; E=mc<sup>2</sup> by <a href="https://example.com/a?x=1&amp;y=2">Jane</a>\n\u00a9 \u2117 \u266a';
ok(AA.toText(M)==='Music: H2O & E=mc2 by Jane\n\u00a9 \u2117 \u266a','toText removes the tags and decodes the entities');
ok(pv(M)==='Music: H2O & E=mc2\u2026','the first-words preview is built from the readable text (never shows tags)');
const T=AA.tree(M);
const flat=n=>n.t==='text'?n.v:'['+n.tag+(n.href?' '+n.href:'')+':'+n.kids.map(flat).join('')+']';
ok(T.map(flat).join('')==='[b:Music:] H[sub:2]O & E=mc[sup:2] by [a https://example.com/a?x=1&y=2:Jane]\n\u00a9 \u2117 \u266a','tree(): b / sub / sup / a understood, entities decoded, link address kept');
ok(AA.tree('<a href="javascript:alert(1)">x</a>')[0].href==='','a link that is not http(s) loses its address (shown as plain words)');
ok(AA.tree('<script>alert(1)</script><img src=x onerror=y>')[0].t==='text','tags outside the five are plain text, never elements');
ok(AA.tree('<b>open <i>nested</b> stray</i> end').map(flat).join('')==='[b:open [i:nested]] stray end','unclosed and stray tags cannot break the structure');
ok(AA.tree('Tom & Jerry <3 and 5 < 6').map(flat).join('')==='Tom & Jerry <3 and 5 < 6','older plain text with & and < still reads as typed');
const aaSrc=rd('./js/audioAttribution.js').replace(/\/\*[\s\S]*?\*\//g,'');
const inner=[...aaSrc.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map(m=>m[1].trim());
ok(/createTextNode/.test(aaSrc)&&inner.length===1&&inner[0]==='ICON_SVG','credit text goes in as text nodes; the only innerHTML is the fixed music-note icon');

/* ---------- 4. worker ---------- */
let worker=null;
try{worker=(await import('./worker.mjs')).default}catch(e){console.log('skip worker part (copy worker.js to worker.mjs to run it)')}
if(worker){
  const store=new Map(),ops={put:0};
  const kv={async get(k){const e=store.get(k);return e?e.value:null},async getWithMetadata(k){const e=store.get(k);return e?{value:e.value,metadata:e.metadata??null}:{value:null,metadata:null}},async put(k,v,o){ops.put++;store.set(k,{value:v,metadata:o?.metadata})}};
  const env={MEDIA_KV:kv,ASSETS:{fetch:async()=>new Response('a')}},ctx={waitUntil(){}},BASE='https://example.workers.dev',TOKEN='SMCAT-TEST-9f7b2d4c-20260918';
  const mk=n=>Array.from({length:n},(_,i)=>({id:'id'+i,type:'slideshow',title:'T'+i,subtitle:'',thumbnail:'https://x.test/t'+i+'.jpg',media:['https://x.test/'+i+'a.jpg','https://x.test/'+i+'b.jpg'],audio:'https://x.test/a'+i+'.mp3',author:'',category:'c',date:'202609020901'}));
  const pub=items=>worker.fetch(new Request(BASE+'/__sky_catalog_publish',{method:'POST',headers:{'Content-Type':'application/json','X-Sky-Catalog-Test-Token':TOKEN},body:JSON.stringify({test:true,preview:false,source:'t',contract:items})}),env,ctx);
  let items=mk(8);let r=await pub(items);let j=await r.json();
  ok(r.status===200&&j.storedCount===8,'first publish stores 8 items');
  ops.put=0;r=await pub(mk(8));j=await r.json();
  ok(j.snapshot?.action==='unchanged'&&ops.put===0,'re-publishing records WITHOUT a credit writes nothing (no needless KV writes)');
  items=mk(8);items[3].audioAttribution='  "Song" by Me  ';
  ops.put=0;r=await pub(items);j=await r.json();
  ok(j.storedCount===1,'adding a credit to one item rewrites only that item (stored '+j.storedCount+')');
  r=await worker.fetch(new Request(BASE+'/__sky_catalog'),env,ctx);const snap=await r.json();
  ok(snap.content[3].audioAttribution==='"Song" by Me'&&snap.content.filter(x=>'audioAttribution' in x).length===1,'the snapshot carries the trimmed credit on that item only');
}

console.log(fails?`\n${fails} FAILED`:'\nall passed');
process.exit(fails?1:0);
