/* =========================================================
   FRONT PAGE WHATSAPP BUTTON: PRESS AND HOLD TO SHARE  (js/frontWhatsapp.js)
   ---------------------------------------------------------
   A normal tap on #frontWhatsappButton is a plain link to the group and this
   script does not touch it. This adds one hidden gesture, meant mainly for
   administrators: press and hold the button for about half a second, then let
   go. That opens the phone's share sheet with the group picture
   (assets/whatsapp-group-3x2.jpeg) AND the group link, which WhatsApp receives
   as a photo with the link in its caption. The link is the button's own href, so
   there is one place to change it (index.html); nothing goes through the Worker.

   The picture is 3:2 (1500 x 1000) ON PURPOSE. In the chat bubble on a phone,
   WhatsApp shows a 3:2 landscape window from the middle of the photo, so a
   square picture loses its top and bottom there (measured on a real phone:
   about 17% off each) while desktop shows it whole. The invitation sits in the
   middle of the 3:2 canvas with its edges extended on each side, so the phone
   window shows all of it. If you redo the artwork, keep it 3:2 with the
   important parts away from the very edges.

   The text that goes with it: SHARE_TITLE, then the group link, then
   SHARE_DESCRIPTION (see the constants below; *asterisks* make WhatsApp show
   bold). Edit them there.

   Fallbacks, in this order, each only if the one before is not possible:
     1. picture + message  (browsers that can share files: Android Chrome,
                            iOS Safari 15+, Windows / Mac Chrome, Edge, Safari)
     2. message only       (share sheet without file support, or the picture
                            could not be loaded)
     3. copy the message   (no share sheet at all) and show the same "link
                            copied" picture as the front share button

   Other ways in: Shift+Enter on the focused button, or from the console
   FrontWhatsapp.share() and FrontWhatsapp.url().

   Details that matter:
     - The share opens when the finger is LIFTED, not when the hold time is
       reached: browsers only allow the share sheet from a finished tap.
     - The picture is fetched a quarter of a second into a press (an ordinary
       tap is shorter, so ordinary visitors never download it), so it is
       normally ready by the time the finger lifts. If it is not, the share
       waits for it for up to 1.5 seconds. It is kept in memory afterwards.
     - A press that is held, moved away from the button, or cancelled shares
       nothing. The tap that would follow a successful hold is swallowed, so it
       never also opens WhatsApp.
     - The browser's own press-and-hold menu (touch screens) is suppressed
       on this button only. A right-click with a mouse still gives the normal
       menu, so "Copy link address" there gives the group link.
     - The link goes in the message text, not in a separate link field,
       because some phones drop the link field when a picture is attached.

   Nothing here runs until the button is pressed, and a failure never reaches
   the rest of the app.
   ========================================================= */
(function(){
    "use strict";

    const BUTTON_ID      = "frontWhatsappButton";
    const IMAGE_SRC      = "assets/whatsapp-group-3x2.jpeg";   /* 3:2: see the note on the picture shape below */
    const IMAGE_NAME     = "whatsapp-group.jpeg";
    /* The message: the title, then the group link, then the description. WhatsApp
       shows *text between asterisks* in bold. Edit freely; keep the link line. */
    const SHARE_TITLE    = "Join our WhatsApp Community";
    const SHARE_DESCRIPTION = [
        "Genesis 1:2-3",
        "2 And the earth was without form, and void; and darkness was upon the face of the deep. And the Spirit of God moved upon the face of the waters.",
        "3 And God said, Let there be light: and there was light",
        "",
        "*...pay it forward by passing it on...*"
    ].join("\n");

    const PREFETCH_MS    = 250;     /* into a press, start loading the picture */
    const HOLD_MS        = 550;     /* how long a press must last to count */
    const MOVE_TOLERANCE = 12;      /* px the finger / mouse may drift during the hold */
    const CLICK_GUARD_MS = 700;     /* a click this soon after a shared hold is ignored */
    const IMAGE_WAIT_MS  = 1500;    /* longest a share waits for a picture still loading */

    /* the same picture, element and timing as js/frontShare.js (styled by #frontShareCopiedFeedback) */
    const FEEDBACK_ID  = "frontShareCopiedFeedback";
    const FEEDBACK_SRC = "assets/link-copied.gif";
    const FEEDBACK_MS  = 1100;

    let feedbackTimer = 0;
    let imageFile = null;           /* the picture, once loaded */
    let imagePending = null;        /* the load in progress */

    /* the group link is the button's own href (a full https address) */
    function groupUrl(){
        try{
            const b = document.getElementById(BUTTON_ID);
            const href = b && b.getAttribute("href");
            return /^https:\/\//i.test(href || "") ? href : "";
        }catch(_){
            return "";
        }
    }

    /* ---------------------------------------------------------
       The picture
       --------------------------------------------------------- */
    function loadImage(){
        if(imageFile) return Promise.resolve(imageFile);
        if(imagePending) return imagePending;
        imagePending = Promise.resolve()
            .then(function(){ return fetch(IMAGE_SRC); })
            .then(function(res){
                if(!res || !res.ok) throw new Error("picture not loaded");
                return res.blob();
            })
            .then(function(blob){
                imageFile = new File([blob], IMAGE_NAME, { type: blob.type || "image/jpeg" });
                return imageFile;
            })
            .catch(function(){ return null; })
            .then(function(file){
                imagePending = null;     /* a failed load can be tried again next time */
                return file;
            });
        return imagePending;
    }

    /* the picture if it is ready now, otherwise wait for it (but not for long) */
    function pictureForShare(){
        if(imageFile) return Promise.resolve(imageFile);
        const wait = new Promise(function(resolve){ window.setTimeout(function(){ resolve(null); }, IMAGE_WAIT_MS); });
        return Promise.race([loadImage(), wait]);
    }

    /* ---------------------------------------------------------
       Copy + confirmation (last fallback)
       --------------------------------------------------------- */
    function showCopiedFeedback(){
        try{
            if(!document.body) return;
            let el = document.getElementById(FEEDBACK_ID);
            if(!el){
                el = document.createElement("img");
                el.id = FEEDBACK_ID;
                el.alt = "Link copied";
                el.setAttribute("aria-hidden", "true");
                el.draggable = false;
                document.body.appendChild(el);
            }
            window.clearTimeout(feedbackTimer);
            el.classList.remove("visible");
            el.src = "";
            el.src = FEEDBACK_SRC;
            window.requestAnimationFrame(function(){ el.classList.add("visible"); });
            feedbackTimer = window.setTimeout(function(){ el.classList.remove("visible"); }, FEEDBACK_MS);
        }catch(_){ }
    }

    async function copyText(text){
        if(navigator.clipboard && typeof navigator.clipboard.writeText === "function"){
            try{
                await navigator.clipboard.writeText(text);
                return true;
            }catch(_){ /* fall through to the legacy path */ }
        }
        try{
            const field = document.createElement("textarea");
            field.value = text;
            field.setAttribute("readonly", "");
            field.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
            document.body.appendChild(field);
            field.select();
            field.setSelectionRange(0, field.value.length);
            const ok = document.execCommand("copy");
            field.remove();
            return !!ok;
        }catch(_){
            return false;
        }
    }

    async function copyAndConfirm(text){
        if(await copyText(text)) showCopiedFeedback();
    }

    /* ---------------------------------------------------------
       Share: picture + link, else link, else copy
       --------------------------------------------------------- */
    function canShareData(data){
        try{
            if(typeof navigator.share !== "function") return false;
            return typeof navigator.canShare !== "function" || navigator.canShare(data);
        }catch(_){
            return false;
        }
    }

    /* try each way in turn; closing the share sheet stops everything, any other failure moves on */
    function runShare(options, message, i){
        if(i >= options.length){ copyAndConfirm(message); return; }
        const data = options[i];
        if(!canShareData(data)){ runShare(options, message, i + 1); return; }
        let p;
        try{
            p = navigator.share(data);
        }catch(_){
            runShare(options, message, i + 1);
            return;
        }
        if(p && typeof p.then === "function"){
            p.catch(function(err){
                if(err && err.name === "AbortError") return;
                runShare(options, message, i + 1);
            });
        }
    }

    /* title, then the link, then the description: the same text whether or not the picture goes with it */
    function buildMessage(url){
        return SHARE_TITLE + "\n" + url + "\n\n" + SHARE_DESCRIPTION;
    }

    function shareGroup(){
        const url = groupUrl();
        if(!url) return;

        const message  = buildMessage(url);
        const textOnly = { title: SHARE_TITLE, text: message };

        /* the picture is normally ready already, so the share opens inside the release */
        if(imageFile){
            runShare([{ files: [imageFile], title: SHARE_TITLE, text: message }, textOnly], message, 0);
            return;
        }
        pictureForShare().then(function(file){
            const options = [];
            if(file) options.push({ files: [file], title: SHARE_TITLE, text: message });
            options.push(textOnly);
            runShare(options, message, 0);
        });
    }

    /* ---------------------------------------------------------
       The gesture
       --------------------------------------------------------- */
    function init(){
        const button = document.getElementById(BUTTON_ID);
        if(!button || button.dataset.waBound === "true") return;
        button.dataset.waBound = "true";

        let prefetchTimer = 0;
        let timer = 0;
        let down = false;          /* a press is in progress */
        let armed = false;         /* ...and has lasted HOLD_MS */
        let touchLike = false;     /* finger or pen (not a mouse) */
        let pointerId = null;
        let startX = 0, startY = 0;
        let swallowClickUntil = 0;

        function reset(){
            if(prefetchTimer){ window.clearTimeout(prefetchTimer); prefetchTimer = 0; }
            if(timer){ window.clearTimeout(timer); timer = 0; }
            down = false;
            armed = false;
            pointerId = null;
            button.classList.remove("is-armed");
        }

        button.addEventListener("pointerdown", function(e){
            /* primary button / first finger only (a right-click keeps the normal menu) */
            if(e.isPrimary === false || (e.button !== undefined && e.button !== 0)) return;
            reset();
            down = true;
            pointerId = e.pointerId;
            touchLike = e.pointerType !== "mouse";
            startX = e.clientX;
            startY = e.clientY;
            prefetchTimer = window.setTimeout(function(){
                prefetchTimer = 0;
                if(down) loadImage();
            }, PREFETCH_MS);
            timer = window.setTimeout(function(){
                timer = 0;
                if(!down) return;
                armed = true;
                button.classList.add("is-armed");
                try{ if(navigator.vibrate) navigator.vibrate(12); }catch(_){ }
            }, HOLD_MS);
        });

        button.addEventListener("pointermove", function(e){
            if(!down || e.pointerId !== pointerId) return;
            const dx = e.clientX - startX, dy = e.clientY - startY;
            if(dx * dx + dy * dy > MOVE_TOLERANCE * MOVE_TOLERANCE) reset();
        });

        button.addEventListener("pointerup", function(e){
            if(!down || e.pointerId !== pointerId) return;
            const shared = armed;
            reset();
            if(!shared) return;                         /* an ordinary tap: the link does its job */
            swallowClickUntil = Date.now() + CLICK_GUARD_MS;
            if(typeof e.preventDefault === "function") e.preventDefault();
            shareGroup();                               /* called inside the release, as browsers require */
        });

        button.addEventListener("pointercancel", reset);

        /* a mouse that leaves the button abandons the hold (a finger keeps being tracked) */
        button.addEventListener("pointerleave", function(e){
            if(e.pointerType === "mouse") reset();
        });

        /* the click that follows a shared hold must not also open the group */
        button.addEventListener("click", function(e){
            if(Date.now() < swallowClickUntil){
                swallowClickUntil = 0;
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);

        /* touch screens: no browser link menu while the button is pressed */
        button.addEventListener("contextmenu", function(e){
            if((down && touchLike) || armed || Date.now() < swallowClickUntil) e.preventDefault();
        });

        /* keyboard route for the same thing (a plain Enter still follows the link) */
        button.addEventListener("keydown", function(e){
            if(e.key === "Enter" && e.shiftKey){
                e.preventDefault();
                shareGroup();
            }
        });

        button.addEventListener("dragstart", function(e){ e.preventDefault(); });
    }

    window.FrontWhatsapp = { share: shareGroup, url: groupUrl };

    if(document.readyState === "loading"){
        document.addEventListener("DOMContentLoaded", init);
    }else{
        init();
    }
})();
