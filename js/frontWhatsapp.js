/* =========================================================
   FRONT PAGE WHATSAPP BUTTON: PRESS AND HOLD TO SHARE  (js/frontWhatsapp.js)
   ---------------------------------------------------------
   A normal tap on #frontWhatsappButton is a plain link to the group and this
   script does not touch it. This adds one hidden gesture, meant mainly for
   administrators: press and hold the button for about half a second, then let
   go. That shares the app's own /whatsapp address (see WHATSAPP_GROUP_URL in
   worker.js), whose link preview uses assets/whatsapp-group.jpeg and which
   forwards whoever opens it to the group.

     Phones / tablets  opens the native share sheet (title, text, link)
     No share sheet    copies the link and shows the same "link copied" picture
                       as the front share button (frontShare.js)
     Keyboard          Shift+Enter on the focused button does the same
     Console           FrontWhatsapp.share()  /  FrontWhatsapp.url()

   Details that matter:
     - The share opens when the finger is LIFTED, not when the hold time is
       reached: browsers only allow the share sheet from a finished tap.
     - A press that is held, moved away from the button, or cancelled shares
       nothing. The tap that would follow a successful hold is swallowed, so
       it never also opens WhatsApp.
     - The browser's own press-and-hold menu (touch screens) is suppressed
       on this button only. A right-click with a mouse still gives the normal
       menu, so "Copy link address" there gives the group link itself.
     - The link follows the address the app was opened from, so share from
       the address you want people to see (for example the custom domain).

   Nothing here runs until the button is pressed, and a failure never reaches
   the rest of the app.
   ========================================================= */
(function(){
    "use strict";

    const BUTTON_ID      = "frontWhatsappButton";
    const SHARE_PATH     = "/whatsapp";
    const SHARE_TITLE    = "Join our WhatsApp group";
    const SHARE_TEXT     = "Join our WhatsApp group";

    const HOLD_MS        = 550;     /* how long a press must last */
    const MOVE_TOLERANCE = 12;      /* px the finger / mouse may drift during the hold */
    const CLICK_GUARD_MS = 700;     /* a click this soon after a shared hold is ignored */

    /* the same picture, element and timing as js/frontShare.js (styled by #frontShareCopiedFeedback) */
    const FEEDBACK_ID  = "frontShareCopiedFeedback";
    const FEEDBACK_SRC = "assets/link-copied.gif";
    const FEEDBACK_MS  = 1100;

    let feedbackTimer = 0;

    function shareUrl(){
        let origin = "";
        try{ origin = window.location.origin || ""; }catch(_){ }
        return /^https?:\/\//i.test(origin) ? origin + SHARE_PATH : "";
    }

    /* ---------------------------------------------------------
       Copy + confirmation (fallback when there is no share sheet)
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

    async function copyAndConfirm(url){
        if(await copyText(url)) showCopiedFeedback();
    }

    /* ---------------------------------------------------------
       Share
       --------------------------------------------------------- */
    function shareGroup(){
        const url = shareUrl();
        if(!url) return;
        const data = { title: SHARE_TITLE, text: SHARE_TEXT, url: url };
        try{
            if(typeof navigator.share === "function" &&
               (typeof navigator.canShare !== "function" || navigator.canShare(data))){
                const p = navigator.share(data);
                if(p && typeof p.then === "function"){
                    p.catch(function(err){
                        /* closing the share sheet is not an error */
                        if(err && err.name === "AbortError") return;
                        copyAndConfirm(url);
                    });
                }
                return;
            }
        }catch(_){ /* fall through to copying */ }
        copyAndConfirm(url);
    }

    /* ---------------------------------------------------------
       The gesture
       --------------------------------------------------------- */
    function init(){
        const button = document.getElementById(BUTTON_ID);
        if(!button || button.dataset.waBound === "true") return;
        button.dataset.waBound = "true";

        let timer = 0;
        let down = false;          /* a press is in progress */
        let armed = false;         /* ...and has lasted HOLD_MS */
        let touchLike = false;     /* finger or pen (not a mouse) */
        let pointerId = null;
        let startX = 0, startY = 0;
        let swallowClickUntil = 0;

        function reset(){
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

    window.FrontWhatsapp = { share: shareGroup, url: shareUrl };

    if(document.readyState === "loading"){
        document.addEventListener("DOMContentLoaded", init);
    }else{
        init();
    }
})();
