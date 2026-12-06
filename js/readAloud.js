"use strict";

/* =========================================================
   readAloud.js - "Listen" for books (Reader).

   Reads the open book aloud with the device's own voices
   (the browser's speechSynthesis). Nothing is sent anywhere:
   no server, no API, no Cloudflare request, no cost.

   How it works
   - The text of a page comes from pdf.js (Renderer.pageText),
     from the PDF the Reader already has open. Only the page(s)
     being read are asked for, never the whole book, so no extra
     bytes are fetched beyond what reading itself needs.
   - The text is tidied (lines joined, split words repaired, bullet
     marks and repeated headers/footers/page numbers dropped), cut
     into sentences, and spoken one sentence at a time. Short chunks
     avoid a Chrome bug that silences long speech, and let pause /
     resume work on every browser.
   - It reads what is on screen (one page on a phone, two on a
     desktop spread), turns the page by itself, and carries on.
     If the reader turns the page by hand, it follows.
   - Pause = stop speaking and remember the sentence; resume picks
     up from the start of that sentence.

   Limits (by design)
   - A page with no text layer (a scan or a picture) is skipped; three
     empty spreads in a row stop the reading with a note.
   - Voices and quality are whatever the device offers. iPhones stop
     speaking when the screen locks; the button then shows "paused".

   How things are SAID (names, acronyms, "e.g.", colons / semicolons / dashes,
   list commas, the silence after a paragraph) lives in js/readAloudRules.js.
   That file is optional: without it the text is spoken as tidied here. Whatever happens
   (rules file missing, a rule failing) enforce() below still spells MMICJ, says "icj" as "eye see jay", says CONTENTS and other words in capitals (LORD) as plain words, and removes colons,
   semicolons and dashes from the very last text handed to the voice.

   Page turns it makes itself are silent (the turn sound would talk over the voice).

   Reader hooks used: Reader.isOpen / page / pages / spread / next,
   Renderer.pageText, and the "skyreader:pageChanged | bookOpened |
   closed" DOM events that Reader.emit now also dispatches.
========================================================= */

window.ReadAloud=(function(){

const api={};

const KEY="mm-readaloud";

/* Is the Listen (headphones) button shown to a reader who has not touched the setting?
   TESTING PHASE: false = hidden until "Show Listen (read aloud) button" is ticked in Settings.
   WHEN TESTING IS FINISHED: change this one word to true and the button is visible for everybody
   (a reader who explicitly switched it off or on keeps their own choice). */
const SHOW_BUTTON_BY_DEFAULT=true;
const MAX_CHUNK=220;
/* true: the lines of a title that wrapped only because the line was full are read as one title (no pause between
   them); a gap, another type size or a closing mark still separates them. false: every title line stands alone. */
const JOIN_WRAPPED_TITLES=true;
const RATE_MIN=0.6,RATE_MAX=1.8;

const SS=(typeof window!=="undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance==="function")
    ? window.speechSynthesis : null;
const Utter=SS ? window.SpeechSynthesisUtterance : null;

api.supported=!!SS;

/*-------------------------------------------------------
  Settings (this browser only)
-------------------------------------------------------*/

const clampRate=v=>{
    v=Number(v);
    if(!isFinite(v)||v<=0)return 1;
    return Math.max(RATE_MIN,Math.min(RATE_MAX,v));
};

function loadSettings(){
    try{
        const o=JSON.parse(localStorage.getItem(KEY)||"{}");
        return {rate:clampRate(o.rate||1),voice:typeof o.voice==="string"?o.voice:"",good:typeof o.good==="string"?o.good:"",showButton:typeof o.showButton==="boolean"?o.showButton:null};
    }catch(e){
        return {rate:1,voice:"",good:"",showButton:null};
    }
}

let settings=loadSettings();

function saveSettings(){
    try{localStorage.setItem(KEY,JSON.stringify(settings));}catch(e){}
}

api.getSettings=()=>({rate:settings.rate,voice:settings.voice});

/* button visibility: null in settings = the reader never chose, so SHOW_BUTTON_BY_DEFAULT decides */
api.isButtonVisible=()=>settings.showButton===null?SHOW_BUTTON_BY_DEFAULT:!!settings.showButton;
api.setButtonVisible=function(v){
    settings.showButton=!!v;
    saveSettings();
    applyVisibility();
    if(!settings.showButton)api.stop();      /* hiding the button also stops any reading in progress */
    return api.isButtonVisible();
};
api.setRate=function(v){settings.rate=clampRate(v);saveSettings();return settings.rate;};
api.setVoice=function(uri){settings.voice=String(uri||"");badVoices.delete(settings.voice);level=0;voiceTry=0;errorRun=0;saveSettings();};
api.rateRange=()=>({min:RATE_MIN,max:RATE_MAX});

/*-------------------------------------------------------
  Voices
-------------------------------------------------------*/

const voiceListeners=[];

api.voices=function(){
    if(!SS)return [];
    let list=[];
    try{list=SS.getVoices()||[];}catch(e){}
    return list.map(v=>({uri:v.voiceURI,name:v.name,lang:v.lang,local:!!v.localService,isDefault:!!v.default}));
};

api.onVoices=function(fn){
    if(typeof fn==="function")voiceListeners.push(fn);
};

function notifyVoices(){voiceListeners.forEach(fn=>{try{fn();}catch(e){}});}

if(SS){
    if(typeof SS.addEventListener==="function")SS.addEventListener("voiceschanged",notifyVoices);
    else SS.onvoiceschanged=notifyVoices;
}

function chosenVoice(){
    if(!SS||!settings.voice)return null;
    try{
        return (SS.getVoices()||[]).find(v=>v.voiceURI===settings.voice)||null;
    }catch(e){
        return null;
    }
}

/*=======================================================
  TEXT: pdf.js items -> tidy sentences   (pure functions)
=======================================================*/

const BULLET_START=/^[\u2022\u2023\u25E6\u2043\u2219\u25AA\u25AB\u25CF\u25CB\u25A0\u25A1\u27A2\u27A4\u2713\u2714\u25BA\u25B6\u00B7\u2023]\s*/;
const DASH_BULLET=/^[-\u2013\u2014]\s+/;
const PRIVATE_USE=/[\uE000-\uF8FF]/g;
const INVISIBLE=/[\u0000-\u0008\u000B-\u001F\u007F\u00AD\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060\uFEFF]/g;
const SUP="\u2063";    /* invisible mark left after a superscript: "say a full stop here" (readAloudRules.js turns it into one) */
const TERMINAL=/(?:[.!?\u2026:;]["')\]\u201D\u2019]*|\u2063)$/;
/* superscript digits, signs and letters (footnote marks, verse numbers): normalising would flatten them into "God1" */
const SUPER_CHARS=/[\u00B2\u00B3\u00B9\u2070\u2071\u2074-\u207F\u02B0-\u02B8\u02E0-\u02E4\u1D2C-\u1D6A\u1D78\u1D9B-\u1DBF]+/g;
/* ornamental symbols (stars, diamonds, dingbats, emoji, arrows-in-circles, dagger, asterisk, pipe ...).
   NOT mathematical signs (+ - = < > % etc. are a different Unicode class), not currency, not the degree sign. */
const ORN_CHAR="(?:(?![\\u00B0\\u2103\\u2109\\u2116])[\\p{So}\\u2020\\u2021\\u2022\\u2023\\u2043\\u2219\\u00B7*|\\u00A6\\uFE0F\\u20E3\\u200D\\u{1F3FB}-\\u{1F3FF}])";
const ORN_RUN=new RegExp("(?:\\s*"+ORN_CHAR+")+\\s*","gu");
const PAGE_NUMBER=/^(page\s*)?\d{1,4}(\s*(\/|of)\s*\d{1,4})?$|^[-\u2013\u2014]\s*\d{1,4}\s*[-\u2013\u2014]$/i;
const ABBREV=new Set(["mr","mrs","ms","dr","prof","sr","jr","st","vs","etc","e.g","i.e","no","fig","inc","ltd","co","approx","dept","est","vol","ch","pp","cf"]);

/* "e.g." / "Dr." at the end of a line does not end the sentence */
function endsWithAbbrev(t){
    const w=(String(t).match(/([A-Za-z.]+)\.$/)||[])[1];
    return !!w&&ABBREV.has(w.toLowerCase());
}

/* "God¹ said" -> "God 1<SUP> said";  "m²" -> "m squared";  "1ˢᵗ" -> "1st" */
function supMark(s){
    return s.replace(SUPER_CHARS,(m,off,str)=>{
        const plain=m.normalize("NFKC");
        if(/^(st|nd|rd|th)$/i.test(plain))return plain;
        if(m==="²"||m==="³"){
            const before=str.slice(0,off);
            if(/(^|[^\p{L}])\p{L}{1,2}$/u.test(before)||/[)\]]$/.test(before))return m==="²"?" squared":" cubed";
        }
        return " "+plain+SUP;
    });
}

/* A title drawn with wide letter spacing can reach us as ONE string of single capitals ("C O M M U N I T Y  B O O K L E T").
   A voice reads a row of single letters letter by letter, so the letters are put back together into words.
   Two or more spaces in a row mark the gap between two words; with only single spaces the whole row is one word.
   Only rows of 6+ capitals are touched (so "U S A F" or "A B C" stay as they are), and never a row that is just the
   alphabet in order (the labels "A B C D E F" of a list of choices). */
const SPACED_CAPS=/(^|[^\p{L}\p{N}])(\p{Lu}(?:[ \u00A0\u2009\u200A]+\p{Lu}){5,})(?![\p{L}\p{N}])/gu;
function joinSpacedLetters(str){
    return str.replace(SPACED_CAPS,(m,pre,run)=>{
        const letters=run.replace(/[ \u00A0\u2009\u200A]+/g,"");
        let inOrder=true;
        for(let i=1;i<letters.length;i++)if(letters.charCodeAt(i)!==letters.charCodeAt(i-1)+1){inOrder=false;break;}
        if(inOrder)return m;
        return pre+run.split(/[ \u00A0\u2009\u200A]{2,}/).map(w=>w.replace(/[ \u00A0\u2009\u200A]+/g,"")).join(" ");
    });
}

function tidy(str){
    return joinSpacedLetters(supMark(String(str||""))
        .normalize("NFKC")
        .replace(INVISIBLE," "))
        .replace(/\s+/g," ")
        .trim();
}

/* small, raised pieces of text next to normal-sized text (footnote numbers, verse numbers drawn as
   superscripts in the PDF, not as special characters): returns the set of their positions in items */
function findSuperscripts(items){
    const found=new Set();
    const hs=items.map(i=>i.h||0).filter(h=>h>0).sort((a,b)=>a-b);
    if(hs.length<3)return found;
    const body=hs[hs.length>>1];
    items.forEach((it,i)=>{
        const s=typeof it.s==="string"?it.s.trim():"";
        if(!s||s.length>4||!(it.h>0)||it.h>0.78*body)return;
        if(/^(st|nd|rd|th)$/i.test(s))return;           /* 1st, 2nd, 3rd, 4th */
        const near=[items[i-1],items[i+1]].find(o=>o&&(o.h||0)>=0.9*body&&Math.abs(o.y-it.y)<=0.8*body);
        if(near&&it.y-near.y>=0.15*body)found.add(i);
    });
    return found;
}

/* A title drawn with wide letter spacing ("C O M M U N I T Y   B O O K L E T") can reach us as one item per
   letter. Left alone it is read as a row of single letters and the voice spells it out. A run of 4+ single
   capital letters on one line is put back together into words: a gap clearly wider than the usual gap between
   the letters is the space between two words. A row whose gaps are wide (a list "A   B   C   D", a table) is
   not letter spacing and is left alone. */
function mergeSpacedLetters(items){
    const single=it=>!!it&&typeof it.s==="string"&&/^\p{Lu}$/u.test(it.s.trim());
    const out=[];
    let n=0;
    while(n<items.length){
        if(!single(items[n])){out.push(items[n]);n++;continue;}
        let m=n+1;
        while(m<items.length&&single(items[m])){
            const a=items[m-1],b=items[m],h=Math.max(a.h||0,b.h||0,1);
            if(Math.abs(b.y-a.y)>0.6*h||b.x<a.x||b.x-(a.x+(a.w||0))>4*h)break;
            m++;
        }
        const run=items.slice(n,m);
        n=m;
        if(run.length<4){run.forEach(it=>out.push(it));continue;}
        const h=Math.max(1,...run.map(it=>it.h||0));
        const gaps=[];
        for(let i=1;i<run.length;i++)gaps.push(run[i].x-(run[i-1].x+(run[i-1].w||0)));
        const med=gaps.slice().sort((a,b)=>a-b)[gaps.length>>1];
        if(med>1.0*h){run.forEach(it=>out.push(it));continue;}      /* wide gaps: a list or a table, not letter spacing */
        const wide=g=>g>1.8*Math.max(med,0)&&g-Math.max(med,0)>0.2*h;
        let word=[run[0]];
        const flush=last=>{
            const f=word[0],l=word[word.length-1];
            out.push({s:word.map(it=>it.s.trim()).join(""),x:f.x,y:f.y,w:Math.max(0,l.x+(l.w||0)-f.x),h:Math.max(...word.map(it=>it.h||0)),e:last?!!l.e:false});
        };
        for(let i=1;i<run.length;i++){
            if(wide(gaps[i-1])){flush(false);word=[run[i]];}
            else word.push(run[i]);
        }
        flush(true);
    }
    return out;
}

/* "Hello  world" -> items joined into visual lines */
function toLines(items){
    items=mergeSpacedLetters(items);
    const lines=[];
    let cur=null;
    const push=()=>{if(cur&&cur.t.trim())lines.push(cur);cur=null;};
    const sups=findSuperscripts(items);

    for(let n=0;n<items.length;n++){
        const it=items[n];
        let s=typeof it.s==="string"?it.s:"";
        if(sups.has(n))s=" "+s.trim()+SUP;
        const h=it.h||0;
        if(cur){
            const sameBaseline=Math.abs(it.y-cur.y)<=0.6*Math.max(h,cur.h,1);
            const jumpedBack=it.x<cur.x1-3*Math.max(h,cur.h,10);
            if(!sameBaseline||jumpedBack)push();
        }
        if(!cur)cur={t:"",x0:it.x,x1:it.x,y:it.y,h:h,raw:""};
        if(cur.t&&!/\s$/.test(cur.t)&&!/^\s/.test(s)){
            const gap=it.x-cur.x1;
            if(gap>0.18*(h||cur.h||10))cur.t+=" ";
        }
        cur.t+=s;
        cur.raw+=s;
        cur.x1=Math.max(cur.x1,it.x+(it.w||0));
        cur.h=Math.max(cur.h,h);
        if(it.e)push();
    }
    push();
    return lines;
}

const headerKey=t=>t.toLowerCase().replace(/\d+/g,"#").replace(/\s+/g," ").trim();

/*
 * data: {height, items:[{s,x,y,w,h,e}]}  (y is measured from the bottom of the page)
 * ctx : {page, seen:Map(key -> [pages])}   remembers header/footer lines of the open book
 * returns an array of paragraph strings (each ends with punctuation so the voice pauses)
 */
function buildParagraphs(data,ctx){
    if(!data||!Array.isArray(data.items)||!data.items.length)return [];

    const pageH=data.height||0;
    const raw=toLines(data.items);
    if(!raw.length)return [];

    /* clean each line, notice bullet marks */
    const lines=[];
    let pendingBullet=false;
    for(const l of raw){
        const hadPrivate=PRIVATE_USE.test(l.raw);
        PRIVATE_USE.lastIndex=0;
        const leader=/(\.\s*){4,}/.test(l.t);     /* table-of-contents style "Chapter 1 ........ 5" */
        let bullet=pendingBullet;
        pendingBullet=false;

        /* ornamental symbols are never described: at the start of a line they act as a bullet (a new item),
           anywhere else as a full stop */
        let ornStart=false,hadOrn=false;
        const src=l.t.replace(PRIVATE_USE," ").replace(/(\.\s*){4,}/g," ").replace(ORN_RUN,(m,off,str)=>{
            hadOrn=true;
            if(!str.slice(0,off).trim()){ornStart=true;return "";}
            if(!str.slice(off+m.length).trim())return "";
            return /[.!?\u2026:;,]\s*$/.test(str.slice(0,off))?" ":". ";
        });
        let t=tidy(src);
        if(ornStart)bullet=true;
        if(BULLET_START.test(t)){bullet=true;t=t.replace(BULLET_START,"");}
        else if(DASH_BULLET.test(t)){bullet=true;t=t.replace(DASH_BULLET,"");}
        if(!t){
            /* a bullet or ornament drawn as its own glyph: the next line is a new item */
            if(hadPrivate||hadOrn||/[\u2022\u25CF\u25AA\u25A0\u27A2]/.test(l.t))pendingBullet=true;
            continue;
        }
        if(/^(\(?\d{1,2}[.)]|[a-z][.)])\s/i.test(t))bullet=true;
        lines.push({t:t,x0:l.x0,x1:l.x1,y:l.y,h:l.h,bullet:bullet,leader:leader});
    }
    if(!lines.length)return [];

    /* drop page numbers and headers/footers that repeat from page to page */
    const keep=[];
    for(const l of lines){
        const inTop=pageH>0&&l.y>pageH*0.92;
        const inBottom=pageH>0&&l.y<pageH*0.08;
        if(inTop||inBottom){
            if(PAGE_NUMBER.test(l.t))continue;
            if(ctx&&ctx.seen){
                const k=headerKey(l.t);
                const pages=ctx.seen.get(k)||[];
                const elsewhere=pages.some(p=>p!==ctx.page);
                if(!pages.includes(ctx.page)){pages.push(ctx.page);if(pages.length>6)pages.shift();ctx.seen.set(k,pages);}
                if(elsewhere)continue;
            }
        }
        keep.push(l);
    }
    if(!keep.length)return [];

    /* reference width of each line: the widest line in the same column */
    const minX=Math.min(...keep.map(l=>l.x0));
    const maxX=Math.max(...keep.map(l=>l.x1));
    const pageW=Math.max(1,maxX-minX);
    const colMax=l=>{
        let m=0;
        for(const o of keep){
            if(Math.abs(o.x0-l.x0)<=0.1*pageW)m=Math.max(m,o.x1-o.x0);
        }
        return m||1;
    };
    const isFull=l=>(l.x1-l.x0)>=0.8*colMax(l);   /* a wrapped line runs to within about one word of the margin */

    /* The usual distance between two lines of the same paragraph on this page (median), as a multiple of the
       type size, so a big title with its own normal line spacing is not mistaken for "a gap between paragraphs"
       just because its lines are further apart than the lines of the small body text. */
    const pitches=[];
    for(let i=1;i<keep.length;i++){
        const a=keep[i-1],b=keep[i],dy=a.y-b.y,lh=Math.max(a.h,b.h,8);
        if(dy>0&&dy<=2.2*lh&&Math.abs(a.h-b.h)<=0.15*Math.max(a.h,b.h)&&Math.abs(a.x0-b.x0)<=0.1*pageW)pitches.push(dy/lh);
    }
    pitches.sort((p,q)=>p-q);
    const pitchRatio=pitches.length>=3?pitches[pitches.length>>1]:0;

    /* the usual type size of the page: the size most of the text is set in */
    const bySize=keep.map(l=>({h:l.h,n:l.t.length})).sort((p,q)=>p.h-q.h);
    let bodyH=0;
    {const half=bySize.reduce((n,x)=>n+x.n,0)/2;let acc2=0;for(const x of bySize){acc2+=x.n;if(acc2>=half){bodyH=x.h;break;}}}
    const centre=l=>(l.x0+l.x1)/2;

    const continues=(prev,l)=>{
        if(l.bullet||prev.leader)return false;
        const dy=prev.y-l.y;
        const lineH=Math.max(prev.h,l.h,8);
        if(dy<=0||dy>2.2*lineH)return false;          /* new block, new column, or a big gap */
        if(Math.abs(prev.h-l.h)>0.15*Math.max(prev.h,l.h))return false;   /* a heading, caption or other type size */
        if(pitchRatio&&dy>1.4*pitchRatio*lineH&&!/^[a-z]/.test(l.t))return false;   /* a visible gap between lines: a new paragraph, not a wrapped line */
        if(TERMINAL.test(prev.t)&&!endsWithAbbrev(prev.t)&&!/^[a-z]/.test(l.t))return false;   /* the sentence ended */
        /* A title is usually set bigger than the text. Its lines are short and in Title Case, so the tests below
           would call every line a separate piece. A bigger-than-body line followed by a line of the same size,
           the same alignment (left or centred), the normal line spacing and no full stop, colon or question
           mark before it, is a title that wrapped: the two lines are read together. A real break made with
           Enter has a different look: a bigger gap, another size, or a mark at the end of the line. */
        if(JOIN_WRAPPED_TITLES&&bodyH&&prev.h>=1.2*bodyH&&!/[:;]\s*$/.test(prev.t)
            &&dy<=1.5*(pitchRatio||1.25)*lineH
            &&(Math.abs(prev.x0-l.x0)<=0.03*pageW||Math.abs(centre(prev)-centre(l))<=0.03*pageW))return true;
        if(!isFull(prev))return /^[a-z]/.test(l.t);   /* short line: only join mid-sentence */
        return true;                                  /* a wrapped line */
    };

    const paras=[];
    let acc="",prev=null;
    const flush=()=>{
        if(!acc)return;
        if(!TERMINAL.test(acc)&&!/[,]$/.test(acc))acc+=".";
        paras.push(acc);
        acc="";
    };
    for(const l of keep){
        if(acc&&prev&&continues(prev,l)){
            if(/[A-Za-z\u00C0-\u024F]-$/.test(acc)&&/^[a-z\u00DF-\u024F]/.test(l.t))acc=acc.slice(0,-1)+l.t;
            else acc+=" "+l.t;
        }else{
            flush();
            acc=l.t;
        }
        prev=l;
    }
    flush();

    return paras
        .map(p=>p
            .replace(/https?:\/\/\S+|www\.\S+/gi," ")
            .replace(/(\.\s*){4,}/g," ")
            .replace(/[_=~*#|]{3,}/g," ")
            .replace(/\s+/g," ")
            .trim())
        .filter(p=>/[\p{L}\p{N}]/u.test(p));
}

function splitLong(s,max){
    const out=[];
    while(s.length>max){
        const win=s.slice(0,max);
        let cut=Math.max(win.lastIndexOf(", "),win.lastIndexOf("; "),win.lastIndexOf(": "),win.lastIndexOf(" \u2014 "));
        if(cut<max*0.4)cut=win.lastIndexOf(" ");
        if(cut<=0)cut=max-1;
        out.push(s.slice(0,cut+1).trim());
        s=s.slice(cut+1).trim();
    }
    if(s)out.push(s);
    return out;
}

/* paragraphs -> sentence-sized chunks */
function splitSentences(paras,max){
    max=max||MAX_CHUNK;
    const out=[];
    for(const para of paras){
        const parts=[];
        const re=/[.!?\u2026]+["')\]\u201D\u2019]*(?=\s|$)/g;
        let last=0,m;
        while((m=re.exec(para))){
            const end=m.index+m[0].length;
            parts.push(para.slice(last,end));
            last=end;
        }
        if(last<para.length)parts.push(para.slice(last));

        /* glue "Dr." / "e.g." style pieces to what follows */
        const glued=[];
        for(const p of parts){
            const t=p.trim();
            if(!t)continue;
            const prev=glued[glued.length-1];
            if(prev){
                const w=(prev.match(/([A-Za-z.]+)\.$/)||[])[1];
                if(w&&ABBREV.has(w.toLowerCase())){glued[glued.length-1]=prev+" "+t;continue;}
            }
            glued.push(t);
        }
        for(const g of glued){
            if(!/[\p{L}\p{N}]/u.test(g))continue;
            if(g.length<=max)out.push(g);
            else out.push(...splitLong(g,max));
        }
    }
    return out;
}

api._text={tidy,toLines,buildParagraphs,splitSentences,splitLong,endsWithAbbrev};

/*=======================================================
  SPEECH + READING LOOP
=======================================================*/

let state="idle";            /* idle | loading | speaking | paused */
let session=0;               /* bumped to invalidate every callback of an older run */
let cursor=0;                /* index of the chunk being spoken (or next to speak) */
let resumeInfo=null;         /* {start, chunks, index} while paused */
let autoUntil=0;             /* page changes before this time were made by us */
let restartTimer=0;
const live=[];               /* keeps utterances referenced (Safari drops unreferenced ones) */
let ctx={book:null,seen:new Map(),page:0};
const textCache=new Map();
let extractErrors=0;         /* pages whose text could not be read in this run (the browser's PDF engine threw, which is not the same as "no text") */
let diag=null;               /* the speech check report: exists only while the speech test document is open */

const sleep=ms=>new Promise(r=>setTimeout(r,ms));

function bookId(){
    try{
        const b=window.Reader&&Reader.book&&Reader.book();
        return b?String(b.id||b.url||b.title||"book"):null;
    }catch(e){return null;}
}

function resetBookMemory(){
    textCache.clear();
    ctx={book:bookId(),seen:new Map(),page:0};
}

async function chunksForPage(p){
    if(textCache.has(p))return textCache.get(p);
    if(!window.Renderer||typeof Renderer.pageText!=="function")return [];
    let data=null,err=null;
    const t0=Date.now();
    try{data=await Renderer.pageText(p);}catch(e){data=null;err=e||new Error("unknown error");extractErrors++;}
    ctx.page=p;
    const chunks=[];
    const R=window.ReadAloudRules;      /* optional: js/readAloudRules.js (how things are said) */
    const gap=R&&R.gaps&&R.gaps.paragraph>0?R.gaps.paragraph:0;
    for(const para of buildParagraphs(data,ctx)){
        const parts=splitSentences([para]);
        let lastOfParagraph=-1;
        parts.forEach((raw,i)=>{
            const plain=raw.replace(/\s*\u2063\s*/g,". ").trim();    /* without the rules file a superscript is still a full stop */
            const end=i===parts.length-1;
            let pieces;
            try{
                if(R&&typeof R.spokenParts==="function")pieces=R.spokenParts(raw,{end:end});
                else if(R&&typeof R.spoken==="function")pieces=[{text:R.spoken(raw,{end:end}),gap:0}];
                else pieces=[{text:plain,gap:0}];
            }catch(e){pieces=[{text:plain,gap:0}];}
            /* a number that starts a sentence (a verse number) arrives as its own piece with its own silent gap */
            for(const pc of pieces){
                const say=enforce(pc&&pc.text||"");
                if(!/[\p{L}\p{N}]/u.test(say))continue;
                chunks.push({text:say,page:p,gap:pc.gap>0?pc.gap:0});
                lastOfParagraph=chunks.length-1;
            }
        });
        /* a real silence after every paragraph, title or line that stands alone */
        if(lastOfParagraph>=0)chunks[lastOfParagraph].gap=gap;
    }
    if(diag)diagPage(p,data,err,Date.now()-t0,chunks.length);
    if(!err){                           /* a page that could not be read is tried again next time, not remembered as empty */
        textCache.set(p,chunks);
        if(textCache.size>14)textCache.delete(textCache.keys().next().value);
    }
    return chunks;
}

/* The last word before the voice. Runs on every piece that is spoken, so the rules hold even when
   js/readAloudRules.js is missing or one of its rules fails: MMICJ is always spelled letter by letter, "icj" is "eye see jay", CONTENTS and other words in capitals (LORD) are plain words,
   and no colon, semicolon or dash is ever left in the text for the voice to pronounce. */
/* Words in capitals (LORD, GOD'S, THE) are said as plain words, not letter by letter. The lists live in
   js/readAloudRules.js (api.capsAsWords); when that file is missing these built-in ones are used. */
const CAPS_DEFAULT={enabled:true,minLength:3,joined:["LORD","GOD","JEHOVAH","JESUS","CHRIST"],
    shortWords:["AN","AS","AT","BE","BY","DO","GO","HE","IF","IN","IS","ME","MY","NO","OF","ON","OR","SO","TO","UP","WE"],
    spelled:["USA","USPS","UAE","UFO","FBI","CIA","IRS","BBC","CNN","NBA","NFL","YMCA","DNA","PDF","DVD","USB","URL","FAQ","SMS","GPS","ATM","CPU","GPU","ISBN","DIY","VIP","RSVP","NGO","CEO","CFO","CTO","HIV","WWI","WWII","NIV","ESV","KJV","NKJV","NASB","NLT","NRSV","YHWH"]};
function capsToWords(t){
    const R=window.ReadAloudRules;
    if(R&&typeof R.capitals==="function"){try{return R.capitals(t);}catch(e){}}
    const c=(R&&R.capsAsWords)||CAPS_DEFAULT;
    if(c.enabled===false)return t;
    const spelled=new Set((c.spelled||[]).map(x=>String(x).toUpperCase())),short=new Set((c.shortWords||[]).map(x=>String(x).toUpperCase()));
    const min=Math.max(2,c.minLength||3);
    /* small capitals split by the PDF ("L ORD", "G OD", "L ord") are put back together first */
    (c.joined||[]).map(x=>String(x).toUpperCase()).filter(x=>/^\p{Lu}{2,}$/u.test(x)).forEach(x=>{
        const ch=Array.from(x),SEP="[\\u00AD\u200B-\u200D\u2060\uFEFF\\s]?";
        t=t.replace(new RegExp("(^|[^\\p{L}\\p{N}])("+ch[0]+SEP+ch.slice(1).join("")+"|"+ch[0]+SEP+ch.slice(1).join("").toLowerCase()+")(?![\\p{L}\\p{N}])","gu"),
            (m,pre,word)=>pre+word.replace(/[\u00AD\u200B-\u200D\u2060\uFEFF\s]/g,""));
    });
    const ROMAN=/^(?=[IVXLCDM])M{0,4}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
    return t.replace(/(^|[^\p{L}\p{N}])(\p{Lu}{2,})(['\u2019][sS])?(?![\p{L}\p{N}])/gu,(m,pre,tok,poss)=>{
        if(spelled.has(tok))return m;
        if(tok.length<min&&!(tok.length===2&&short.has(tok)))return m;
        if(!/[AEIOUY]/.test(tok.normalize("NFD").replace(/[\u0300-\u036f]/g,"")))return m;
        if(ROMAN.test(tok))return m;
        return pre+tok.toLowerCase()+(poss?poss.toLowerCase():"");
    });
}

function basicEnforce(t){
    return String(t==null?"":t)
        /* with a real space between its letters ("MM icj") it only counts at a word edge: "Hmm i c j" keeps its "mm" */
        .replace(/(m[\s\u00AD\u200B-\u200D\u2060\uFEFF]?m[\s\u00AD\u200B-\u200D\u2060\uFEFF]?i[\s\u00AD\u200B-\u200D\u2060\uFEFF]?c[\s\u00AD\u200B-\u200D\u2060\uFEFF]?j)(\.(?=[a-z]{2,24}(?![a-z0-9])))?/gi,(m,name,dot,off,str)=>{
            if(/\s/.test(name)){
                const L=c=>!!c&&/[\p{L}\p{N}]/u.test(c),nx=str.charAt(off+name.length);
                if(L(str.charAt(off-1))||(L(nx)&&!(/[sS]/.test(nx)&&!L(str.charAt(off+name.length+1)))))return m;
            }
            return dot?" em em eye see jay dot ":" em em eye see jay ";
        })
        /* "icj" anywhere (the letters touching, a soft hyphen allowed): a voice says "ick jay" */
        .replace(/(i[\u00AD\u200B-\u200D\u2060\uFEFF]?c[\u00AD\u200B-\u200D\u2060\uFEFF]?j)(\.(?=[a-z]{2,24}(?![a-z0-9])))?/gi,(m,name,dot)=>dot?" eye see jay dot ":" eye see jay ")
        /* "CONTENTS" in capitals is spelled out by the voice: it is the ordinary word */
        .replace(/(^|[^\p{L}\p{N}])contents(?![\p{L}\p{N}])/giu,"$1contents")
        /* any other word in capitals (LORD) is an ordinary word too; MMICJ / ICJ were already replaced above */
        .replace(/^[\s\S]*$/,capsToWords)
        .replace(/\s*[:;\uFF1A\uFF1B\u037E]\s*/g,", ")
        .replace(/\s*(?:--+|[\u2012-\u2015])\s*/g,", ")
        .replace(/\s+[-\u2010\u2011]+\s+/g,", ")
        .replace(/[-\u2010\u2011]+(?!\d)/g," ")
        .replace(/(\s*,){2,}/g,",").replace(/\s+([,.!?])/g,"$1").replace(/\s+/g," ").trim();
}

function enforce(text){
    const R=window.ReadAloudRules;
    let t=String(text==null?"":text);
    if(R&&typeof R.enforce==="function"){
        try{t=R.enforce(t);}catch(e){}
    }
    return basicEnforce(t);
}
api._enforce=enforce;

/* When the phone's speech engine rejects a piece of text (voice / language / synthesis error), Listen
   starts that piece again with a more cautious setup, up to three times:
     level 1  the device's own default voice (no chosen voice, no language)
     level 2  a voice picked explicitly to match the phone's language (some engines refuse "no voice");
              if that voice is refused too, the next few matching voices are tried one after another
     level 3  the same, at normal speed, one piece at a time (nothing queued ahead)
   level 0 = normal. The level stays for the rest of the session (and goes back to 0 when the voice is changed). */
let level=0;
const RECOVERABLE=["language-unavailable","voice-unavailable","synthesis-failed","synthesis-unavailable","invalid-argument"];

function voiceCount(){
    try{return SS?(SS.getVoices()||[]).length:0;}catch(e){return 0;}
}

/* A phone only starts loading its voice list when it is first asked (and Share Mode never opens Settings, which is the
   other place that asks), so a Listen tap on a freshly opened page can meet an EMPTY list: no chosen voice can be found
   and every fallback level would then speak with "no voice" as well. The list is asked for as soon as the page is up
   (api.init) and a start waits briefly for it. Resolves at once when the list is there, or when the phone has none. */
let voicesWaited=false;      /* waited once already: a phone that never lists voices is not made to wait on every start */
async function voicesReady(ms){
    if(!SS||voiceCount()>0)return true;
    if(voicesWaited)return false;
    voicesWaited=true;
    const t0=Date.now();
    while(Date.now()-t0<ms){
        await sleep(100);
        if(voiceCount()>0)return true;
    }
    return voiceCount()>0;
}

/* A piece that is handed to the engine but never starts (no start, no end, no error: the engine is frozen) is treated
   like a refused piece after this long, so the same fallback levels get their turn instead of nothing happening. */
let START_STALL_MS=6000;
api._setStallMs=ms=>{START_STALL_MS=ms;};      /* for the tests */

let voiceTry=0;           /* which of the candidate voices level 2 is on */

/* Voices that were refused during this session (usually their voice data is not installed on the phone). They are not
   picked as fallbacks, and the reader's own choice is swapped back (see revertBadVoice). Cleared on reload or when the
   reader picks that voice again on purpose. */
const badVoices=new Set();

function voiceByUri(uri){
    if(!SS||!uri)return null;
    try{return (SS.getVoices()||[]).find(v=>v.voiceURI===uri)||null;}catch(e){return null;}
}

/* a piece that really started speaking proves its voice setting works ("" = the device default) */
function noteWorked(u){
    if(!u||u._lvl!==0)return;
    badVoices.delete(u._setting);
    if(settings.good!==u._setting){settings.good=u._setting;saveSettings();}
}

/* The voice the reader picked was refused by the phone. Some Android speech engines then refuse EVERY voice until they
   are restarted, so a voice that does not work must not stay chosen: put back the last setting that spoke (or the device
   default) and say so. Returns true when it switched. Does nothing when the refused voice is one that has spoken before:
   then the engine is the problem, not the voice. */
let lastSwitchBack="";
function revertBadVoice(u){
    if(!u||u._lvl!==0||!settings.voice||u._setting!==settings.voice||settings.voice===settings.good)return false;
    /* The phone has not listed its voices yet (a cold start): the chosen voice was never really used (no voice list = the
       engine's own default), so it is not the voice's fault. Keep the reader's choice. */
    if(voiceCount()===0)return false;
    const bad=voiceByUri(settings.voice);
    lastSwitchBack=describeVoice(bad||{voiceURI:settings.voice});
    badVoices.add(settings.voice);
    settings.voice=voiceByUri(settings.good)?settings.good:"";
    saveSettings();
    notifyVoices();
    toast("That voice is not available on this phone. Switched back.",5000);
    return true;
}

/* cancel() even when the browser says nothing is speaking: after an error some phones keep a dead item in their queue */
function hardCancel(){
    if(!SS)return;
    try{SS.cancel();}catch(e){}
}

/* voices that suit the phone's language, best first: the exact language, the same language family,
   the device default, English, then the rest; voices stored on the device before online ones */
function candidateVoices(){
    let list=[];
    try{list=SS.getVoices()||[];}catch(e){}
    list=list.filter(v=>!badVoices.has(v.voiceURI));
    if(!list.length)return [];
    const norm=l=>String(l||"").toLowerCase().replace("_","-");
    const want=norm((typeof navigator!=="undefined"&&navigator.language)||(document.documentElement&&document.documentElement.lang)||"en-US");
    const base=want.split("-")[0];
    const out=[];
    const add=f=>{
        list.filter(f).sort((a,b)=>(b.localService?1:0)-(a.localService?1:0)).forEach(v=>{if(out.indexOf(v)<0)out.push(v);});
    };
    add(v=>norm(v.lang)===want);
    add(v=>norm(v.lang).split("-")[0]===base);
    add(v=>v.default);
    add(v=>norm(v.lang).split("-")[0]==="en");
    add(()=>true);
    return out.slice(0,8);
}
function autoVoice(){
    const c=candidateVoices();
    return c.length?c[Math.min(voiceTry,c.length-1)]:null;
}

function makeUtterance(text){
    const u=new Utter(enforce(text));
    u.rate=level>=3?1:settings.rate;
    const v=level===0?chosenVoice():level>=2?autoVoice():null;
    if(v){u.voice=v;u.lang=v.lang;}
    u._lvl=level;u._setting=level===0?settings.voice:"";
    if(diag)diagUtterance(v,u);
    return u;
}

let errorRun=0;

function speakList(list,from,token){
    return new Promise(resolve=>{
        let next=from,ended=from-1;
        let holdAt=-1;                 /* a piece followed by a silent gap: nothing after it is queued until the gap is over */
        const total=list.length;
        let dead=false;                /* this run was replaced by a restart in safe mode: its late callbacks are ignored */
        cursor=from;
        const done=()=>{if(token===session&&!dead)resolve(true);};
        let stallTimer=0;
        const started=[],queued=[];
        const stopRun=()=>{clearTimeout(stallTimer);};
        /* a piece the phone cannot speak (an error, or no sign of life at all): start it again with a more cautious
           setup. Returns false when every level has been used. */
        const recover=(u,i)=>{
            if(level>=3)return false;
            const swapped=revertBadVoice(u);       /* the reader's own voice was the problem: back to the one that worked */
            if(swapped){}
            else if(level===2&&voiceTry<Math.min(candidateVoices().length,6)-1)voiceTry++;      /* the next voice */
            else{level++;voiceTry=0;}
            if(level===1&&!settings.voice)level=2;   /* level 1 would be exactly what just failed (no chosen voice): go to a voice picked by language */
            dead=true;
            stopRun();
            hardCancel();
            try{SS.resume();}catch(e){}
            setTimeout(()=>{
                if(token!==session)return;
                speakList(list,i,token).then(resolve);
            },swapped?400:level>=3?900:350);       /* a stuck engine needs a moment before it takes the next request */
            return true;
        };
        const giveUp=code=>{
            stopRun();
            session++;
            setState("idle");
            if(diag)diagEnded("Speech stopped with the error: "+(code||"unknown"));
            toast(code==="not-allowed"
                ? "Speech was blocked. Tap Listen again."
                : (code==="audio-busy"||code==="audio-hardware")
                    ? "Audio is busy. Close other apps and tap Listen."
                    : speechFailedMessage(code),6000);
            resolve(false);
        };
        /* only the piece at the front of the queue is watched: the ones behind it cannot start before it ends */
        const watch=i=>{
            clearTimeout(stallTimer);
            if(started[i]||!queued[i])return;
            stallTimer=setTimeout(()=>{
                if(token!==session||dead||started[i]||ended>=i)return;
                if(diag)diagSpeechError("stalled");
                if(!recover(queued[i],i))giveUp("stalled");
            },START_STALL_MS);
        };
        const enqueue=()=>{
            while(token===session&&!dead&&next<total&&next-ended<=(level>=3?1:2)&&holdAt<0){
                const i=next++;
                const u=makeUtterance(list[i].text);
                queued[i]=u;
                u.onstart=()=>{if(token!==session||dead)return;started[i]=true;if(ended===i-1)clearTimeout(stallTimer);noteWorked(u);if(diag)diagStarted(i);};
                const gapMs=list[i].gap>0&&i<total-1?Math.round(list[i].gap/settings.rate):0;
                if(gapMs>0)holdAt=i;
                const finish=()=>{
                    if(token!==session||dead)return;
                    ended=i;cursor=i+1;
                    clearTimeout(stallTimer);
                    if(ended>=total-1)done();
                    else if(holdAt===i){
                        setTimeout(()=>{if(token!==session||dead)return;holdAt=-1;enqueue();},gapMs);
                    }
                    else enqueue();
                    if(!dead&&token===session&&i+1<next)watch(i+1);       /* the next piece, already queued, is now at the front */
                };
                u.onend=()=>{errorRun=0;finish();};
                u.onerror=ev=>{
                    if(token!==session||dead)return;
                    const code=ev&&ev.error;
                    if(code==="canceled"||code==="interrupted")return;
                    if(diag)diagSpeechError(code);
                    /* a voice / language the phone cannot use: start this piece again with a more cautious setup */
                    if(RECOVERABLE.indexOf(code)>=0&&recover(u,i))return;
                    errorRun++;
                    if(code==="not-allowed"||code==="audio-busy"||code==="audio-hardware"||errorRun>=3){giveUp(code);return;}
                    finish();
                };
                live.push(u);
                if(live.length>6)live.shift();
                try{SS.speak(u);}catch(e){finish();return;}
                if(ended===i-1)watch(i);
            }
        };
        enqueue();
    });
}

/* The notice is kept short so it fits the small toast; the error code and voice count go to the console for debugging. */
function speechFailedMessage(code){
    try{console.warn("[ReadAloud] speech failed:",code||"unknown",voiceCount()+" voice(s) reported");}catch(e){}
    return "Speech is not working. Check device settings.";
}

function spreadPages(){
    const sp=Reader.spread();
    const pages=[];
    for(let p=sp.start;p<=sp.end;p++)pages.push(p);
    return {start:sp.start,end:sp.end,pages};
}

async function waitForTurn(before,token){
    const t0=Date.now();
    while(token===session&&Date.now()-t0<3500){
        await sleep(120);
        if(Reader.spread().start!==before){await sleep(350);return true;}
    }
    return Reader.spread().start!==before;
}

/* Page turns that Listen makes by itself are silent: the turn sound would play over the voice,
   and every one is a sound-file request. Only the two turn sounds are swapped out, briefly and
   only here; the Mute setting is not touched. */
let silenced=false;
function silenceTurnSounds(ms){
    const A=window.AudioController;
    if(!A||silenced||typeof A.playPageCurl!=="function"||typeof A.playPageTurn!=="function")return;
    silenced=true;
    const curl=A.playPageCurl,turn=A.playPageTurn;
    const noCurl=()=>false,noTurn=()=>false;
    A.playPageCurl=noCurl;
    A.playPageTurn=noTurn;
    setTimeout(()=>{
        if(A.playPageCurl===noCurl)A.playPageCurl=curl;
        if(A.playPageTurn===noTurn)A.playPageTurn=turn;
        silenced=false;
    },ms);
}

async function turnPage(before,token){
    autoUntil=Infinity;
    silenceTurnSounds(2200);
    try{
        for(let tries=0;tries<12&&token===session;tries++){
            if(Reader.spread().end>=Reader.pages())return false;
            const r=Reader.next();
            if(r!==false)return await waitForTurn(before,token);
            await sleep(250);              /* the flip engine was busy: try again */
        }
        return false;
    }finally{
        autoUntil=Date.now()+800;
    }
}

async function run(token,resume){
    let emptyStreak=0;
    let first=resume||null;
    await voicesReady(2000);                 /* a freshly opened page (Share Mode) may not have its voice list yet */
    if(token!==session)return;

    while(token===session){
        if(!window.Reader||!Reader.isOpen()){finish(token);return;}

        const sp=spreadPages();
        let chunks,from=0;

        if(first&&first.start===sp.start){
            chunks=first.chunks;from=first.index;
        }else{
            chunks=[];
            for(const p of sp.pages){
                const c=await chunksForPage(p);
                if(token!==session)return;
                chunks.push(...c);
            }
        }
        first=null;
        resumeInfo={start:sp.start,chunks:chunks,index:from};

        if(!chunks.length){
            emptyStreak++;
            if(emptyStreak>=3){
                /* "the browser could not read the page" and "the page has no text" are different problems */
                const failed=extractErrors>0;
                if(diag)diagEnded(failed?"The text of the pages could not be read.":"The pages have no readable text.");
                finish(token,failed?"Couldn't read this page's text.":"No readable text here.");
                return;
            }
        }else{
            emptyStreak=0;
            setState("speaking");
            const ok=await speakList(chunks,from,token);
            if(token!==session||!ok)return;
        }

        if(sp.end>=Reader.pages()){if(diag)diagEnded("Reached the end of the document.");finish(token,"Finished reading.");return;}

        setState("loading");
        const moved=await turnPage(sp.start,token);
        if(token!==session)return;
        if(!moved){finish(token);return;}
    }
}

function finish(token,message){
    if(token!==session)return;
    session++;
    resumeInfo=null;
    setState("idle");
    if(message)toast(message);
}

function cancelSpeech(){
    if(!SS)return;
    try{if(SS.speaking||SS.pending||SS.paused)SS.cancel();}catch(e){}
}

function begin(resume){
    if(!SS||!window.Reader||!Reader.isOpen())return;
    clearTimeout(restartTimer);
    session++;
    const token=session;
    cancelSpeech();
    errorRun=0;
    extractErrors=0;
    setState("loading");
    /* some browsers drop a speak() issued in the same tick as cancel() */
    setTimeout(()=>{if(token===session)run(token,resume);},SS.speaking?120:0);
}

api.start=function(){diagBegin();begin(null);};

api.pause=function(){
    if(state!=="speaking"&&state!=="loading")return;
    session++;
    if(resumeInfo)resumeInfo.index=Math.min(cursor,resumeInfo.chunks.length);
    cancelSpeech();
    setState("paused");
};

api.resume=function(){
    if(state!=="paused")return;
    const info=resumeInfo;
    if(info&&window.Reader&&Reader.isOpen()&&Reader.spread().start===info.start&&info.index<info.chunks.length)begin(info);
    else begin(null);
};

api.stop=function(){
    session++;
    resumeInfo=null;
    clearTimeout(restartTimer);
    cancelSpeech();
    setState("idle");
    if(diag&&!diag.ended)diagEnded("Stopped.");
};

api.toggle=function(){
    if(!SS)return;
    if(state==="speaking"||state==="loading")api.pause();
    else if(state==="paused")api.resume();
    else api.start();
};

api.state=()=>state;

/* The voice and speed are fixed on each piece of speech when it is queued, and the loop keeps the piece being
   spoken plus the next two queued ahead (on a short page that is the whole page, even the whole spread). So a
   new voice or speed would only be heard once those had been spoken. This starts reading again from the piece
   being spoken, so the change is heard straight away. Nothing is skipped; that one sentence is just said again. */
function applyNow(){
    if(state!=="speaking")return false;
    const info=resumeInfo;
    if(!info||!window.Reader||!Reader.isOpen()||Reader.spread().start!==info.start)return false;
    info.index=Math.min(cursor,info.chunks.length);
    begin(info);
    return true;
}

/* A few words in the chosen voice and speed, used by the settings panel (it calls this when the voice or the
   speed has been changed). While reading is in progress there is no sample: reading carries on in the new
   voice or speed from the sentence being read. */
api.preview=function(){
    if(!SS||state==="loading")return;
    if(state==="speaking"){applyNow();return;}
    hardCancel();
    const u=makeUtterance("This is how I will read to you.");
    u.onstart=()=>noteWorked(u);
    u.onerror=ev=>{
        const code=ev&&ev.error;
        if(RECOVERABLE.indexOf(code)<0)return;          /* "canceled" and "interrupted" are just a newer sample replacing this one */
        if(revertBadVoice(u)){
            hardCancel();
            setTimeout(()=>{if(state==="idle")api.preview();},500);       /* say the sample again, in the voice that works */
        }else toast(speechFailedMessage(code),5000);
    };
    live.push(u);
    if(live.length>6)live.shift();
    setTimeout(()=>{try{SS.speak(u);}catch(e){}},SS.speaking?120:0);
};

/*=======================================================
  SPEECH CHECK - extra diagnostics for the speech test document ONLY

  Every other document keeps the short notices. When the speech test
  document is open (found by its library id, or by its file name, which
  survives a re-upload), tapping Listen also shows a small panel that
  reports each stage on its own, with a "Copy report" button:
     1. the text of the pages   (did the browser's PDF engine give any?)
     2. the voices              (how many, which one is used)
     3. the speech              (did the first words start, or which error)
  plus the browser, the pdf.js build and the features this browser lacks.
  To point it at another document, edit api.diagnosticBooks.
=======================================================*/

api.diagnosticBooks={
    ids:["book-mwb6vj0c-dl8l","speech-test"],
    fileStem:"read-aloud-speech-test"
};

function isDiagnosticBook(){
    try{
        const b=window.Reader&&Reader.book&&Reader.book();
        if(!b)return false;
        const D=api.diagnosticBooks;
        if(D.ids.indexOf(String(b.id))>=0)return true;
        const hay=(String(b.media||"")+" "+String(b.url||"")+" "+String(b.file||"")).toLowerCase();
        return !!D.fileStem&&hay.indexOf(String(D.fileStem).toLowerCase())>=0;
    }catch(e){return false;}
}

/* browser features newer PDF engines may rely on; a missing one is a lead, not proof */
function featureGaps(){
    const lacks=[];
    const need=(ok,name)=>{if(!ok)lacks.push(name);};
    try{
        need(typeof Map!=="undefined"&&typeof Map.prototype.getOrInsertComputed==="function","Map.getOrInsertComputed");
        need(typeof Promise.try==="function","Promise.try");
        need(typeof Promise.withResolvers==="function","Promise.withResolvers");
        need(typeof Array.fromAsync==="function","Array.fromAsync");
        need(typeof Uint8Array!=="undefined"&&typeof Uint8Array.prototype.toHex==="function","Uint8Array.toHex");
        need(typeof structuredClone==="function","structuredClone");
        need(typeof ReadableStream!=="undefined"&&typeof Symbol!=="undefined"&&Symbol.asyncIterator in ReadableStream.prototype,"ReadableStream async iteration");
        need(typeof Intl!=="undefined"&&typeof Intl.Segmenter==="function","Intl.Segmenter");
    }catch(e){}
    return lacks;
}

function pdfInfo(){
    try{
        const L=window.pdfjsLib;
        if(!L)return "not loaded";
        let build="standard";
        try{if(/\/legacy\//.test(String(L.GlobalWorkerOptions.workerSrc||"")))build="legacy";}catch(e){}
        return (L.version||"unknown version")+" ("+build+" build)";
    }catch(e){return "unknown";}
}

function describeVoice(v){
    return v?(v.name||v.voiceURI||"voice")+" ("+(v.lang||"?")+(v.localService?", on device":", online")+")":"device default voice";
}

function diagVoices(){
    let list=[];
    try{list=SS?(SS.getVoices()||[]):[];}catch(e){}
    return {count:list.length,list:list.slice(0,8).map(describeVoice)};
}

function diagBegin(){
    diagSaved=null;                         /* a fresh reading replaces the kept report on screen */
    if(!isDiagnosticBook()){diagHide();return;}
    let b={};
    try{b=Reader.book()||{};}catch(e){}
    const nav=typeof navigator!=="undefined"?navigator:{};
    let standalone="unknown";
    try{standalone=!!(nav.standalone||(window.matchMedia&&window.matchMedia("(display-mode: standalone)").matches));}catch(e){}
    let muted="unknown";
    try{if(window.AudioController&&AudioController.isMuted)muted=!!AudioController.isMuted();}catch(e){}
    diag={
        t0:Date.now(),
        mode:"panel",showBox:false,note:"",copied:0,ackBad:false,sig:"",ended:null,
        book:{id:String(b.id||""),title:String(b.title||"")},
        env:{
            time:new Date().toISOString(),
            ua:String(nav.userAgent||"unknown"),
            lang:String(nav.language||"unknown"),
            secure:typeof window.isSecureContext==="boolean"?window.isSecureContext:"unknown",
            standalone:standalone,
            muted:muted,
            pdfjs:pdfInfo(),
            lacks:featureGaps(),
            patched:(window.mmicjPolyfilled&&window.mmicjPolyfilled.slice)?window.mmicjPolyfilled.slice():[]
        },
        pages:[],
        speech:{started:null,pieces:0,voice:"",level:0,rate:0,errors:[]}
    };
    diagRender();
}

function diagPage(p,data,err,ms,pieces){
    if(!diag)return;
    const r={page:p,ms:ms,pieces:pieces};
    if(err){
        r.state="error";
        r.error=((err&&err.name)||"Error")+": "+String((err&&err.message)||err).slice(0,200);
    }else if(data===null){
        r.state="skipped";                      /* the book closed or changed while it was being read */
    }else{
        const items=(data.items||[]);
        r.items=items.length;
        r.chars=items.reduce((n,it)=>n+String(it.s||"").trim().length,0);
        r.state=r.chars>0?"ok":"empty";
    }
    const at=diag.pages.findIndex(x=>x.page===p);
    if(at>=0)diag.pages[at]=r;else diag.pages.push(r);
    if(diag.pages.length>12)diag.pages.shift();
    diagRender();
}

function diagUtterance(v,u){
    if(!diag)return;
    diag.speech.voice=describeVoice(v);
    diag.speech.level=level;
    diag.speech.rate=u.rate;
}

function diagStarted(i){
    if(!diag)return;
    if(diag.speech.started===null)diag.speech.started=Date.now()-diag.t0;
    diag.speech.pieces=Math.max(diag.speech.pieces,i+1);
    diagRender();
}

function diagSpeechError(code){
    if(!diag)return;
    diag.speech.errors.push({code:String(code||"unknown"),level:level,voice:diag.speech.voice});
    if(diag.speech.errors.length>12)diag.speech.errors.shift();
    diagRender();
}

function diagEnded(text){
    if(!diag)return;
    diag.ended=text;
    diagRender();
}

/* the three stages and the overall verdict, from what was actually observed */
function diagSummary(){
    const d=diag,v=diagVoices();
    const okPages=d.pages.filter(x=>x.state==="ok");
    const errPages=d.pages.filter(x=>x.state==="error");
    const emptyPages=d.pages.filter(x=>x.state==="empty");
    const rows=[];

    /* 1. the text of the pages */
    if(okPages.length){
        const r=okPages[0];
        rows.push({key:"text",st:"ok",label:"Page text",
            text:"Page "+r.page+": "+r.items+" text items, "+r.chars+" characters."+(errPages.length?" Page "+errPages[0].page+" failed (see report).":"")});
    }else if(errPages.length){
        rows.push({key:"text",st:"bad",label:"Page text",
            text:"Could not read the text of page "+errPages[0].page+". "+errPages[0].error+". This happens inside the browser's PDF engine, before any speech."});
    }else if(emptyPages.length){
        rows.push({key:"text",st:"bad",label:"Page text",text:"Page "+emptyPages[0].page+" gave no text (0 characters), so there is nothing to speak."});
    }else{
        rows.push({key:"text",st:"wait",label:"Page text",text:"Waiting for the first page."});
    }

    /* 2. the voices */
    if(!SS)rows.push({key:"voices",st:"bad",label:"Voices",text:"This browser has no speech support."});
    else if(!v.count)rows.push({key:"voices",st:"bad",label:"Voices",text:"The device reports no voices. Some phones list them a moment late: tap Listen again."});
    else rows.push({key:"voices",st:"ok",label:"Voices",text:v.count+" found."+(d.speech.voice?" Using "+d.speech.voice+".":"")});

    /* 3. the speech */
    const sp=d.speech;
    if(sp.started!==null)rows.push({key:"speech",st:"ok",label:"Speech",text:"Started after "+sp.started+" ms."+(sp.errors.length?" Errors on the way: "+sp.errors.map(e=>e.code).join(", ")+".":"")});
    else if(sp.errors.length)rows.push({key:"speech",st:"bad",label:"Speech",text:"The voice failed: "+sp.errors.map(e=>e.code).join(", ")+"."});
    else rows.push({key:"speech",st:"wait",label:"Speech",text:"Waiting for the first words."});

    /* the verdict */
    let verdict,st;
    if(!SS){verdict="This browser cannot speak.";st="bad";}
    else if(!okPages.length&&errPages.length){verdict="Reading the page text failed on this device, before speech. That points to the browser's PDF engine, not the voice.";st="bad";}
    else if(!okPages.length&&emptyPages.length){verdict="The page has no readable text layer.";st="bad";}
    else if(sp.started!==null){verdict="Working: the text was read and speech started.";st="ok";}
    else if(sp.errors.length){verdict="The text was read, but the voice failed ("+sp.errors[sp.errors.length-1].code+")."+(lastSwitchBack?" A voice that failed was switched back.":"")+" If a voice was changed just before this, close the app completely and open it again; if it still fails, force stop Speech Services by Google in the phone's Android settings.";st="bad";}
    else{verdict="Checking...";st="wait";}
    return {rows:rows,verdict:verdict,st:st,voices:v};
}

function diagReportText(){
    if(!diag)return "";
    const d=diag,S=diagSummary(),sp=d.speech;
    const L=[];
    L.push("MMICJ speech check");
    L.push("Result: "+S.verdict);
    if(d.ended)L.push("Ended: "+d.ended);
    L.push("Time: "+d.env.time);
    L.push("Document: "+(d.book.title||"?")+" ("+d.book.id+")");
    L.push("Device: "+d.env.ua);
    L.push("Language: "+d.env.lang);
    L.push("pdf.js: "+d.env.pdfjs);
    L.push("Browser lacks: "+(d.env.lacks.length?d.env.lacks.join(", "):"none of the features checked"));
    if(d.env.patched&&d.env.patched.length)L.push("Patched by the app: "+d.env.patched.join(", "));
    L.push("Secure page: "+d.env.secure+"; installed app: "+d.env.standalone+"; app muted: "+d.env.muted);
    L.push("Speech support: "+(SS?"yes":"no"));
    L.push("Voices: "+S.voices.count+(S.voices.list.length?" - "+S.voices.list.join("; "):""));
    L.push("Settings: speed "+settings.rate+", saved voice "+(settings.voice||"automatic")+(lastSwitchBack?"; switched back from "+lastSwitchBack:""));
    L.push("Pages:");
    if(!d.pages.length)L.push("  (none read yet)");
    d.pages.forEach(r=>{
        if(r.state==="error")L.push("  page "+r.page+": ERROR "+r.error+" ("+r.ms+" ms)");
        else if(r.state==="skipped")L.push("  page "+r.page+": skipped (the book changed or closed)");
        else if(r.state==="empty")L.push("  page "+r.page+": no text ("+r.items+" items, 0 characters, "+r.ms+" ms)");
        else L.push("  page "+r.page+": ok, "+r.items+" items, "+r.chars+" characters, "+r.pieces+" pieces to speak, "+r.ms+" ms");
    });
    L.push("Speech: "+(sp.started!==null?"started after "+sp.started+" ms":"did not start")+"; pieces spoken so far: "+sp.pieces+"; voice: "+(sp.voice||"none yet")+"; fallback level: "+sp.level+"; speed: "+(sp.rate||settings.rate));
    sp.errors.forEach(e=>L.push("  error: "+e.code+" (level "+e.level+", "+(e.voice||"no voice")+")"));
    return L.join("\n");
}

/* ---- the panel and the tab ----
   The panel is a sheet at the BOTTOM of the screen, just above the page indicator bar (the toolbar with the Listen button is at the top, and stays reachable).
   "Minimize" folds it into a small tab at the bottom left that shows the result and has its own Copy button, so a reader who
   closed it before reading it still has a second chance. Nothing ever pops up over the page while someone is reading: when a
   problem is found while the panel is minimized, the TAB turns reddish orange and glows until it is tapped, and tapping it
   opens the panel. The last report is kept in this browser too: a tab for it appears the next time the speech test document
   is opened, even after the book was closed or the page reloaded. */
const CHECK_KEY="mm-readaloud-check";
let diagEl=null,chipEl=null;
let diagSaved=null;          /* the report kept from an earlier reading, shown as a tab when the test document is opened */
const escHtml=x=>String(x).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

function diagStyle(){
    try{
        if(document.getElementById&&document.getElementById("sr-diag-style"))return;
        const st=document.createElement("style");
        st.id="sr-diag-style";
        st.textContent=
/* bottom: only the fallback; diagPlace() puts them just above the page indicator bar */
".sr-diag{position:fixed;left:8px;right:8px;bottom:calc(env(safe-area-inset-bottom,0px) + 8px);max-height:58vh;overflow:auto;box-sizing:border-box;padding:12px 14px;border-radius:14px;background:#fff;color:#1a1a1a;box-shadow:0 8px 28px rgba(0,0,0,.35);font:14px/1.4 -apple-system,system-ui,Roboto,Arial,sans-serif;-webkit-user-select:text;user-select:text}"+
"@media (min-width:600px){.sr-diag{left:auto;width:420px;right:12px}}"+
".sr-diag *{box-sizing:border-box}"+
".sr-diag-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:16px}"+
".sr-diag-x{border:0;background:#eceff3;color:#1a1a1a;border-radius:8px;padding:6px 12px;font-size:14px}"+
".sr-diag-tip{font-size:13px;color:#333;background:#fff8e1;border-radius:10px;padding:8px 10px;margin:4px 0 8px}"+
".sr-diag-verdict{padding:8px 10px;border-radius:10px;margin:8px 0;font-weight:600}"+
".sr-diag-verdict.ok{background:#e3f6ea;color:#0b5d33}.sr-diag-verdict.bad{background:#fde8e6;color:#8a1c12}.sr-diag-verdict.wait{background:#eef1f5;color:#333}"+
".sr-diag-row{display:flex;gap:8px;margin:6px 0}"+
".sr-diag-st{flex:none;width:64px;text-align:center;border-radius:8px;font-size:12px;font-weight:700;padding:3px 4px;height:max-content;color:#fff}"+
".sr-diag-st.ok{background:#0f7a4a}.sr-diag-st.bad{background:#c0392b}.sr-diag-st.wait{background:#8a95a1}"+
".sr-diag-env{font-size:12px;color:#444;margin-top:8px;word-break:break-word}"+
".sr-diag-copy{width:100%;margin:2px 0 4px;padding:10px;border:0;border-radius:10px;background:#0f7a4a;color:#fff;font-weight:600;font-size:15px}"+
".sr-diag-note{margin-top:6px;font-size:13px;color:#0b5d33}"+
".sr-diag-box{width:100%;height:130px;margin-top:8px;font:12px/1.3 monospace}"+
/* Stacking: in the normal app the panel and tab sit above the reader but BELOW the library (z-index 1900, which is also the phone drawer) and the
   Settings dialog (100000), so neither can paint over a menu. In book fullscreen the whole app is raised to 99999, so they follow it up to just
   under Settings. Share Mode has no such menus and its own layers sit above 1000000, so it keeps the old top layer. */
".sr-diag,.sr-diag-chip{z-index:1800}"+
"body:has(#app.viewerFocus) .sr-diag,body:has(#app.viewerFocus) .sr-diag-chip{z-index:99999}"+
"body.sky-share-mode .sr-diag,body.sky-share-mode .sr-diag-chip{z-index:2000001}"+
/* left: only the fallback; diagPlace() moves the tab to the left edge of the viewer area so it never covers the library column */
".sr-diag-chip{position:fixed;left:10px;bottom:calc(env(safe-area-inset-bottom,0px) + 10px);display:flex;align-items:stretch;border-radius:999px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,.35);font:600 13px/1.2 -apple-system,system-ui,Roboto,Arial,sans-serif}"+
".sr-diag-chip button{border:0;color:#fff;font:inherit;padding:9px 12px}"+
".sr-diag-chip .sr-diag-main{background:#8a95a1;padding-left:14px}.sr-diag-chip.ok .sr-diag-main{background:#0f7a4a}.sr-diag-chip.bad .sr-diag-main{background:#d94418}"+
".sr-diag-chip .sr-diag-tabcopy{background:#1a1a1a;padding-right:14px}"+
/* a problem found while the tab is minimized: the tab glows (a slow pulse) until it is tapped; it never opens by itself */
"@keyframes sr-diag-glow{0%{box-shadow:0 0 0 0 rgba(255,106,40,.8),0 4px 16px rgba(0,0,0,.35)}70%{box-shadow:0 0 0 14px rgba(255,106,40,0),0 4px 16px rgba(0,0,0,.35)}100%{box-shadow:0 0 0 0 rgba(255,106,40,0),0 4px 16px rgba(0,0,0,.35)}}"+
".sr-diag-chip.alert{animation:sr-diag-glow 1.6s ease-out infinite}"+
"@media (prefers-reduced-motion:reduce){.sr-diag-chip.alert{animation:none;box-shadow:0 0 0 4px rgba(255,120,50,.65),0 4px 16px rgba(0,0,0,.35)}}";
        (document.head||document.documentElement||document.body).appendChild(st);
    }catch(e){}
}

/* what the panel shows: the live report of this reading, or the one kept from an earlier reading */
function diagView(){
    if(diag){const S=diagSummary();return {live:true,st:S.st,verdict:S.verdict,text:diagReportText(),state:diag};}
    if(diagSaved)return {live:false,st:diagSaved.st,verdict:diagSaved.verdict,text:diagSaved.text,state:diagSaved};
    return null;
}

/* keep the latest report in this browser (when something new is known), for the "last check" tab */
function diagSave(V){
    const d=V.state;
    if(V.st==="wait"&&!d.ended)return;
    const sig=V.st+"|"+(d.ended||"")+"|"+d.pages.length+"|"+d.speech.errors.length+"|"+(d.speech.started===null?0:1);
    if(sig===d.sig)return;
    d.sig=sig;
    try{localStorage.setItem(CHECK_KEY,JSON.stringify({at:Date.now(),st:V.st,verdict:V.verdict,text:V.text}));}catch(e){}
}

function diagWhen(at){
    try{return at?new Date(at).toLocaleString():"";}catch(e){return "";}
}

function diagMake(cls,label){
    const el=document.createElement("div");
    el.className=cls;
    if(label){el.setAttribute("role","dialog");el.setAttribute("aria-label",label);}
    /* taps on these must not reach the reader underneath (they would turn pages or hide the toolbar) */
    ["pointerdown","pointerup","touchstart","touchend","mousedown","mouseup"].forEach(t=>el.addEventListener(t,ev=>{if(ev&&ev.stopPropagation)ev.stopPropagation();}));
    el.addEventListener("click",ev=>{
        if(ev&&ev.stopPropagation)ev.stopPropagation();
        const t=ev&&ev.target,a=t&&t.closest&&t.closest("[data-act]");
        const act=a&&a.getAttribute&&a.getAttribute("data-act");
        const V=diagView();
        if(!V||!act)return;
        if(act==="minimize"){V.state.mode="chip";diagRender();}
        else if(act==="open"){V.state.mode="panel";diagRender();}
        else if(act==="copy")diagCopy();
    });
    document.body.appendChild(el);
    return el;
}

/* Both the panel and the tab sit IMMEDIATELY ABOVE the page indicator bar (#statusBar), measured where it really is, so they follow
   it on every screen size and in Share Mode (where the bar is fixed above the welcome banner) as well as in the normal Reader.
   They may cover a little of the page; the pages do not reach the bottom. With no bar to measure, the stylesheet's default is used. */
const DIAG_GAP=6;
let diagPlaceTimer=0,diagWatching=false;
function diagPlace(){
    try{
        if(!diagEl&&!chipEl)return;
        let bottom="";
        const bar=document.getElementById&&document.getElementById("statusBar");
        if(bar&&bar.getBoundingClientRect){
            const r=bar.getBoundingClientRect();
            const vh=(document.documentElement&&document.documentElement.clientHeight)||window.innerHeight||0;
            if(r&&r.height>0&&vh>0&&r.top>0&&r.top<=vh)bottom=Math.round(vh-r.top+DIAG_GAP)+"px";
        }
        [diagEl,chipEl].forEach(el=>{if(el)el.style.bottom=bottom;});
        /* the tab keeps to the viewer area: its left edge follows the reader panel, so on a wide screen it sits to the right of the
           library column instead of on top of it (on a phone the reader starts at the screen edge and the stylesheet default is used) */
        if(chipEl){
            let left="";
            const rp=document.getElementById&&document.getElementById("readerPanel");
            if(rp&&rp.getBoundingClientRect){
                const r=rp.getBoundingClientRect();
                const vw=(document.documentElement&&document.documentElement.clientWidth)||window.innerWidth||0;
                if(r&&r.width>0&&r.left>0&&(!vw||r.left<vw))left=Math.round(r.left+10)+"px";
            }
            chipEl.style.left=left;
        }
    }catch(e){}
}
function diagPlaceSoon(){                       /* once more after the layout has settled */
    if(diagPlaceTimer)return;
    diagPlaceTimer=setTimeout(()=>{diagPlaceTimer=0;diagPlace();},350);
}
function diagWatch(){                           /* keep following the bar when the screen turns or resizes */
    if(diagWatching)return;
    diagWatching=true;
    try{
        if(window.addEventListener)["resize","orientationchange"].forEach(t=>window.addEventListener(t,diagPlace));
        if(window.visualViewport&&window.visualViewport.addEventListener)window.visualViewport.addEventListener("resize",diagPlace);
        const bar=document.getElementById("statusBar");
        const rp=document.getElementById("readerPanel");        /* the library column opening or closing changes where the viewer area starts */
        if(typeof ResizeObserver!=="undefined"){
            const ro=new ResizeObserver(diagPlace);
            if(bar)ro.observe(bar);
            if(rp)ro.observe(rp);
        }
    }catch(e){}
}

function diagRender(){
    const V=diagView();
    if(!V){diagRemoveEls();return;}
    const st=V.state;
    if(V.live)diagSave(V);
    /* a problem the reader has had in front of them (the panel was open while it was showing) is "seen" */
    if(st.mode==="panel"&&V.st==="bad")st.ackBad=true;
    diagStyle();
    if(!diagEl)diagEl=diagMake("sr-diag","Speech check");
    if(!chipEl)chipEl=diagMake("sr-diag-chip","");

    const copied=st.copied&&Date.now()-st.copied<2500;
    if(st.mode==="chip"){
        const label=V.live?(V.st==="ok"?"OK":V.st==="bad"?"PROBLEM - tap to open":"checking..."):"last result: "+(V.st==="ok"?"OK":V.st==="bad"?"PROBLEM":"unknown");
        /* reddish orange all the time while there is a problem; it also glows until the reader has looked at it */
        const alert=V.live&&V.st==="bad"&&!st.ackBad;
        chipEl.className="sr-diag-chip "+V.st+(alert?" alert":"");
        chipEl.innerHTML=
            '<button type="button" class="sr-diag-main" data-act="open">Speech check: '+escHtml(label)+'</button>'+
            '<button type="button" class="sr-diag-tabcopy" data-act="copy">'+(copied?"Copied":"Copy")+'</button>';
    }else{
        let body;
        if(V.live){
            const S=diagSummary(),d=diag;
            const rows=S.rows.map(r=>
                '<div class="sr-diag-row"><span class="sr-diag-st '+r.st+'">'+(r.st==="ok"?"OK":r.st==="bad"?"PROBLEM":"...")+'</span><div><b>'+escHtml(r.label)+'</b><br>'+escHtml(r.text)+'</div></div>').join("");
            body=
                '<div class="sr-diag-verdict '+S.st+'">'+escHtml(S.verdict)+(d.ended?'<br><span style="font-weight:400">'+escHtml(d.ended)+'</span>':'')+'</div>'+
                rows+
                '<div class="sr-diag-env">'+escHtml(d.env.ua)+'<br>pdf.js '+escHtml(d.env.pdfjs)+'<br>Browser lacks: '+escHtml(d.env.lacks.length?d.env.lacks.join(", "):"none of the features checked")+(d.env.patched&&d.env.patched.length?'<br>Patched by the app: '+escHtml(d.env.patched.join(", ")):'')+'</div>';
        }else{
            body=
                '<div class="sr-diag-verdict '+V.st+'">'+escHtml(V.verdict)+'</div>'+
                '<div class="sr-diag-env">This report was saved on '+escHtml(diagWhen(diagSaved.at))+', the last time the speech test document was read on this device.</div>';
        }
        diagEl.innerHTML=
            '<div class="sr-diag-head"><b>'+(V.live?"Speech check":"Last speech check")+'</b><button type="button" class="sr-diag-x" data-act="minimize">Minimize</button></div>'+
            '<div class="sr-diag-tip">If anything goes wrong, tap <b>Copy report</b> and send it to the admin. <b>Minimize</b> shrinks this box to a small tab at the bottom of the screen. The tab has its own Copy button, and it turns reddish orange and glows if a problem is found: tap it to open this box again.</div>'+
            '<button type="button" class="sr-diag-copy" data-act="copy">'+(copied?"Report copied":"Copy report")+'</button>'+
            (st.note?'<div class="sr-diag-note">'+escHtml(st.note)+'</div>':'')+
            body+
            (st.showBox?'<textarea class="sr-diag-box" readonly>'+escHtml(V.text)+'</textarea>':'');
    }
    diagEl.style.display=st.mode==="chip"?"none":"";
    chipEl.style.display=st.mode==="chip"?"":"none";
    diagWatch();
    diagPlace();
    diagPlaceSoon();
}

function diagRemoveEls(){
    [diagEl,chipEl].forEach(el=>{try{if(el&&el.parentNode)el.parentNode.removeChild(el);}catch(e){}});
    diagEl=null;chipEl=null;
}

function diagHide(){
    diag=null;
    diagSaved=null;
    diagRemoveEls();
}

/* the report of an earlier reading comes back as a tab when the speech test document is opened */
function diagShowSaved(){
    if(!isDiagnosticBook())return;
    let s=null;
    try{s=JSON.parse(localStorage.getItem(CHECK_KEY)||"null");}catch(e){}
    if(!s||typeof s.text!=="string"||!s.text)return;
    diagSaved={
        st:s.st==="ok"||s.st==="bad"?s.st:"wait",
        verdict:String(s.verdict||""),text:s.text,at:Number(s.at)||0,
        mode:"chip",showBox:true,note:"",copied:0
    };
    diagRender();
}

function diagCopy(){
    const V=diagView();
    if(!V)return;
    const st=V.state,text=V.text;
    const done=ok=>{
        if(diagView()!==null&&diagView().state!==st)return;      /* another report took over meanwhile */
        if(ok){
            st.copied=Date.now();
            st.note="Report copied. Paste it into a message to the admin.";
            setTimeout(()=>diagRender(),2600);
        }else{
            st.note="It could not be copied automatically. Press and hold the text below, choose Select All, then Copy.";
            st.showBox=true;
            st.mode="panel";
        }
        diagRender();
    };
    const fallback=()=>{
        let ok=false;
        try{
            const ta=document.createElement("textarea");
            ta.value=text;ta.setAttribute("readonly","");
            ta.style.position="fixed";ta.style.opacity="0";
            document.body.appendChild(ta);
            ta.select();if(ta.setSelectionRange)ta.setSelectionRange(0,text.length);
            ok=!!document.execCommand&&document.execCommand("copy");
            document.body.removeChild(ta);
        }catch(e){}
        done(ok);
    };
    try{
        if(typeof navigator!=="undefined"&&navigator.clipboard&&navigator.clipboard.writeText){
            navigator.clipboard.writeText(text).then(()=>done(true),fallback);
            return;
        }
    }catch(e){}
    fallback();
}

api.diagnosticReport=()=>diagReportText();
api.diagnosticActive=()=>!!diag;
api.diagnosticSaved=()=>!!diagSaved;

/*-------------------------------------------------------
  Button, state and notices
-------------------------------------------------------*/

let button=null;
let toastEl=null,toastTimer=0;

function toast(text,ms){
    if(!toastEl){
        toastEl=document.createElement("div");
        toastEl.className="sr-listen-toast";
        toastEl.setAttribute("role","status");
        toastEl.setAttribute("aria-live","polite");
        document.body.appendChild(toastEl);
    }
    toastEl.textContent=text;
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>toastEl&&toastEl.classList.remove("on"),ms||3200);
}

const LABELS={
    idle:"Listen to this book",
    loading:"Pause listening",
    speaking:"Pause listening",
    paused:"Resume listening"
};

function setState(s){
    state=s;
    renderButton();
}

function renderButton(){
    if(!button)return;
    const active=state==="speaking"||state==="loading";
    button.dataset.state=state;
    button.setAttribute("aria-pressed",active?"true":"false");
    button.title=LABELS[state];
    button.setAttribute("aria-label",LABELS[state]);
    button.classList.toggle("is-listening",active);
    const use=button.querySelector("use");
    if(use)use.setAttribute("href",active?"#icon-pause":"#icon-listen");
}

/*-------------------------------------------------------
  Events from the Reader
-------------------------------------------------------*/

function onPageChanged(){
    if(state==="paused"){resumeInfo=null;return;}
    if(state!=="speaking"&&state!=="loading")return;
    if(Date.now()<autoUntil)return;                 /* we turned it ourselves */
    /* the reader moved: stop the old page at once (so the running loop can not carry on
       from the old place), then start again from the new page once flipping settles */
    session++;
    cancelSpeech();
    setState("loading");
    clearTimeout(restartTimer);
    restartTimer=setTimeout(()=>{
        if(state==="loading")begin(null);
    },450);
}

function onBookChange(ev){
    diagHide();
    api.stop();
    resetBookMemory();
    if(ev&&ev.type==="skyreader:bookOpened")diagShowSaved();      /* the last speech check comes back as a tab */
}

/* the headphones button is shown only when the reader switched it on in Settings
   (or, once testing is over, when SHOW_BUTTON_BY_DEFAULT is true) and the browser can speak */
function applyVisibility(){
    if(!button)return;
    const show=!!SS&&api.isButtonVisible();
    button.hidden=!show;
    button.style.display=show?"":"none";
}

api.init=function(){
    button=document.getElementById("listenButton");
    if(!button)return;
    applyVisibility();
    if(!SS)return;
    try{SS.getVoices();}catch(e){}           /* starts the phone loading its voice list (Share Mode never opens Settings, which asks too) */
    renderButton();
    button.addEventListener("click",()=>api.toggle());

    document.addEventListener("skyreader:pageChanged",onPageChanged);
    document.addEventListener("skyreader:bookOpened",onBookChange);
    document.addEventListener("skyreader:closed",onBookChange);

    /* the Mute button silences everything: stop talking when it is switched on.
       Listens on the document (not on the button itself) because Share Mode replaces the Mute button with a copy,
       which would drop a listener attached directly to the original. */
    document.addEventListener("click",ev=>{
        const t=ev.target;
        if(!t||!t.closest||!t.closest("#muteButton"))return;
        setTimeout(()=>{
            if(window.AudioController&&AudioController.isMuted&&AudioController.isMuted()&&(state==="speaking"||state==="loading"))api.pause();
        },0);
    });

    /* phones stop speech when the screen locks: show "paused" instead of pretending */
    document.addEventListener("visibilitychange",()=>{
        if(document.visibilityState!=="visible")return;
        if(state==="speaking"&&!SS.speaking&&!SS.pending)api.pause();
    });
    window.addEventListener("pagehide",()=>cancelSpeech());
};

if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",api.init);
else api.init();

return api;

})();
