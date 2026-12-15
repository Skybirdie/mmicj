"use strict";

/*
=========================================================
 Swipe between sections  (js/swipeSections.js)

 On a touch screen, a single-finger horizontal swipe moves between
 the top-level sections, in this order:

     Front Page  >  Books  >  Videos  >  Images/Graphics

 Dragging the finger RIGHT-to-LEFT goes to the NEXT section
 (Front Page -> Books -> Videos -> Images/Graphics); dragging
 LEFT-to-RIGHT goes back. There is no wrap-around: swiping past
 either end does nothing. To flip the direction, change DIRECTION.

 It is a pure add-on. It only calls AppSwitcher.show() /
 AppSwitcher.current() (the same calls the section buttons make),
 reads a few "is something open?" answers from the viewers, and
 changes nothing else apart from a short slide-in animation of the
 section that appears (see SLIDE_MS; swipes only, buttons stay instant). It never calls preventDefault(), so scrolling,
 page turns, panning, pinch zoom and every other gesture behave
 exactly as before. Remove the <script> tag in index.html and the
 feature is gone.

 WHEN A SWIPE IS IGNORED (so a stray drag can never close or stop
 what someone is enjoying; AppSwitcher.show() closes the open item
 of the section it leaves):
   - an item is open in the Book Reader, Video viewer or
     Slideshow viewer (swipe works on the landing / library
     screens only), or the browser is in fullscreen
   - a dialog, Settings, a menu or an item-info popover is open
   - HTML5 media is playing on the Front Page
   - the touch begins near the left/right screen edge (the browser's
     own back/forward gesture), inside the Front Page media panel,
     on a slider / text field / video / canvas / iframe, or inside
     anything that owns its own touch gestures (touch-action:none),
     such as the circle grid
   - the touch begins on a shelf that scrolls sideways (the Books shelf,
     video and slideshow rows) and the swipe would scroll that shelf.
     The shelf always wins while it can still move that way; once it is
     at its end, one more swipe in that direction (the shelf not moving)
     moves on to the next / previous section
   - more than one finger is used, the movement is mostly vertical,
     it is too short or too slow, or text is being selected
   - Share Mode pages (/s/...), which have their own navigation

 Settings -> Navigation -> "Swipe between sections" turns it off.
 The choice is kept in localStorage under STORAGE_KEY. The row only
 appears on devices that have a touch screen.
=========================================================
*/

window.SwipeSections = (function () {

    const ORDER = ["front", "reader", "video", "slideshow"];

    /* +1: dragging right-to-left moves to the NEXT section (standard
       swipe convention). Use -1 to reverse both directions. */
    const DIRECTION = 1;

    const STORAGE_KEY = "mmicj_swipe_sections";

    const EDGE_PX = 24;            /* ignore touches starting this close to a side edge */
    const MIN_DISTANCE_PX = 80;    /* shortest accepted swipe...                          */
    const MIN_DISTANCE_FRACTION = 0.22; /* ...or this share of the screen width, if larger */
    const MAX_DISTANCE_PX = 160;   /* never ask for more than this                        */
    const MAX_DURATION_MS = 700;   /* slower drags are not swipes                         */
    const HORIZONTAL_RATIO = 2;    /* sideways travel must be >= 2x the vertical travel   */
    const VERTICAL_CANCEL_PX = 14; /* clearly scrolling up/down: stop tracking            */
    const COOLDOWN_MS = 600;       /* no second switch right after one                    */

    /* The slide: the section that appears slides in from the side the finger is
       travelling towards (swipe right-to-left: it arrives from the right) while
       fading in. Set SLIDE_MS to 0 to switch it off. Only swipes slide; the
       section buttons still switch instantly, as before. */
    const SLIDE_MS = 260;
    const SLIDE_DISTANCE = "22%";
    const SLIDE_EASING = "cubic-bezier(0.22, 0.8, 0.28, 1)";

    /* The root element of each section (the same ids AppSwitcher uses). */
    const ROOT_IDS = {
        front: "frontPage",
        reader: "app",
        video: "videoSection",
        slideshow: "slideshowSection"
    };

    /* Touches starting on these never switch sections. Buttons and links are
       allowed on purpose: the Front Page doors and library cards are large
       touch targets, and a drag that starts on one never produces a tap. */
    const IGNORE_START_SELECTOR = [
        "input", "select", "textarea", "iframe", "video", "audio", "canvas",
        "[role=\"slider\"]", "[contenteditable=\"true\"]",
        ".front-media-content", ".front-media-controls",
        ".skymedia-zoom-container"
    ].join(",");

    /* #viewerBackground / #viewerArea are the Book Reader's zoom and page-turn surface
       (touch-action:none), and the Books landing screen is drawn inside them. While a
       book is open blocked() already stops every swipe, so on the landing these two
       are not treated as owning the gesture. */
    const READER_SURFACE_IDS = ["viewerBackground", "viewerArea"];

    /* Open overlays that block swiping (the check for generic modals is
       [aria-modal="true"] that is actually visible). */
    const OPEN_OVERLAY_SELECTOR = [
        ".sr-settings-panel.visible",
        "#frontMenuPanel.is-open",
        ".responsive-app-menu.is-open",
        ".item-info-popover.open"
    ].join(",");

    const supported =
        typeof navigator !== "undefined" &&
        ((navigator.maxTouchPoints || 0) > 0 || "ontouchstart" in window);

    let enabled = true;

    try {
        enabled = localStorage.getItem(STORAGE_KEY) !== "off";
    }
    catch (error) {
        /* Storage unavailable: stay on. */
    }

    let tracking = false;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let startScrollers = [];
    let lastSwitch = 0;


    /*-------------------------------------------------------
      Pure decisions (unit tested)
    -------------------------------------------------------*/

    /* Is this movement a horizontal swipe, and which way?
       Returns +1 (finger moved right-to-left, as DIRECTION=1 wants "next"),
       -1 (left-to-right, "previous") or 0 (not a swipe). */
    function decide(dx, dy, ms, width) {

        if (!(ms >= 0) || ms > MAX_DURATION_MS) {
            return 0;
        }

        const needed = Math.min(
            MAX_DISTANCE_PX,
            Math.max(MIN_DISTANCE_PX, (Number(width) || 0) * MIN_DISTANCE_FRACTION)
        );

        const ax = Math.abs(dx);
        const ay = Math.abs(dy);

        if (!(ax >= needed) || ax < HORIZONTAL_RATIO * ay) {
            return 0;
        }

        return (dx < 0 ? 1 : -1) * DIRECTION;
    }

    /* The section id one step from `current`, or null at either end. */
    function step(current, direction) {

        const at = ORDER.indexOf(current);

        if (at < 0 || !direction) {
            return null;
        }

        const next = at + (direction > 0 ? 1 : -1);

        return next >= 0 && next < ORDER.length ? ORDER[next] : null;
    }


    /*-------------------------------------------------------
      "Is it safe to switch right now?"
      Anything unexpected counts as NOT safe.
    -------------------------------------------------------*/

    function isVisible(element) {

        if (!element || element.hidden) {
            return false;
        }

        if (!element.getClientRects || element.getClientRects().length === 0) {
            return false;
        }

        const style = window.getComputedStyle(element);

        return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) !== 0;
    }

    function itemIsOpen(section) {

        try {

            if (section === "reader") {
                return !window.Reader || typeof Reader.isOpen !== "function" || Reader.isOpen() !== false;
            }

            if (section === "video") {
                return !window.VideoViewer || typeof VideoViewer.getCurrentVideo !== "function" || !!VideoViewer.getCurrentVideo();
            }

            if (section === "slideshow") {
                return !window.SlideshowViewer || typeof SlideshowViewer.getCurrent !== "function" || !!SlideshowViewer.getCurrent();
            }

            if (section === "front") {
                /* Front Page media that is audibly playing. (A YouTube iframe cannot be asked.) */
                return Array.from(document.querySelectorAll("#frontPage audio, #frontPage video"))
                    .some(media => !media.paused && !media.ended);
            }

        }
        catch (error) {
            return true;
        }

        return false;
    }

    function overlayIsOpen() {

        try {

            if (document.querySelector(OPEN_OVERLAY_SELECTOR)) {
                return true;
            }

            return Array.from(document.querySelectorAll("[aria-modal=\"true\"]")).some(isVisible);

        }
        catch (error) {
            return true;
        }
    }

    function selectionActive() {

        try {
            const selection = window.getSelection && window.getSelection();
            return !!(selection && !selection.isCollapsed && String(selection).length > 0);
        }
        catch (error) {
            return false;
        }
    }

    function blocked() {

        if (!enabled || !supported) {
            return true;
        }

        if (!window.AppSwitcher || typeof AppSwitcher.show !== "function" || typeof AppSwitcher.current !== "function") {
            return true;
        }

        try {
            if (window.ShareManager && typeof ShareManager.isShareMode === "function" && ShareManager.isShareMode()) {
                return true;
            }
        }
        catch (error) {
            return true;
        }

        if (document.fullscreenElement || document.webkitFullscreenElement) {
            return true;
        }

        if (ORDER.indexOf(AppSwitcher.current()) < 0) {
            return true;
        }

        return itemIsOpen(AppSwitcher.current()) || overlayIsOpen();
    }

    function scrollEdges(scroller) {

        const max = scroller.scrollWidth - scroller.clientWidth;

        return {
            atStart: scroller.scrollLeft <= 1,
            atEnd: scroller.scrollLeft >= max - 1
        };
    }

    /* May a touch that began on `target` at horizontal position `x` start a swipe?
       Returns null (no) or the list of sideways-scrolling shelves under the finger.
       A shelf keeps every drag while it can still scroll that way; a swipe may only
       "hand off" to a section change when the shelf was already at its end in the
       swiping direction and has not moved (see onTouchEnd / handOffAllowed). */
    function mayStartOn(target, x) {

        if (typeof x !== "number" || x < EDGE_PX || x > (window.innerWidth || 0) - EDGE_PX) {
            return null;
        }

        let element = target && target.nodeType === 3 ? target.parentElement : target;

        if (!element || typeof element.closest !== "function") {
            return null;
        }

        const scrollers = [];

        try {

            if (element.closest(IGNORE_START_SELECTOR)) {
                return null;
            }

            /* Anything above the touch that owns its own gestures keeps the touch for itself. */
            for (; element && element.nodeType === 1; element = element.parentElement) {

                const style = window.getComputedStyle(element);

                if (style.touchAction === "none" && READER_SURFACE_IDS.indexOf(element.id) < 0) {
                    return null;
                }

                if (
                    (style.overflowX === "auto" || style.overflowX === "scroll") &&
                    element.scrollWidth > element.clientWidth + 1
                ) {
                    scrollers.push({ element, start: scrollEdges(element) });
                }
            }

        }
        catch (error) {
            return null;
        }

        return scrollers;
    }

    /* Finger moved dx (negative = leftwards, which would scroll a shelf towards its end).
       Every shelf under the finger must have been at that end when the touch began,
       and still be there now (it did not scroll during the drag). */
    function handOffAllowed(scrollers, dx) {

        return scrollers.every(item => {

            const now = scrollEdges(item.element);

            return dx < 0
                ? item.start.atEnd && now.atEnd
                : item.start.atStart && now.atStart;
        });
    }


    /* Slide the section that has just appeared in from the side. `dx` is the way the
       finger moved (negative = leftwards, so the new section arrives from the right).
       Purely visual: it only animates a transform and opacity on the section's root,
       and nothing depends on it, so any failure just means no slide. */
    function slideIn(sectionId, dx) {

        try {

            if (!(SLIDE_MS > 0)) {
                return;
            }

            if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
                return;
            }

            const root = document.getElementById(ROOT_IDS[sectionId]);

            if (!root || typeof root.animate !== "function") {
                return;
            }

            const from = (dx < 0 ? "" : "-") + SLIDE_DISTANCE;

            root.animate(
                [
                    { transform: "translateX(" + from + ")", opacity: 0.35 },
                    { transform: "translateX(0)", opacity: 1 }
                ],
                { duration: SLIDE_MS, easing: SLIDE_EASING }
            );

        }
        catch (error) {
            /* No slide is not a problem. */
        }
    }


    /*-------------------------------------------------------
      Touch handling (all listeners passive: never blocks scrolling)
    -------------------------------------------------------*/

    function cancel() {
        tracking = false;
    }

    function onTouchStart(event) {

        cancel();

        try {

            if (!event.touches || event.touches.length !== 1 || blocked()) {
                return;
            }

            const touch = event.touches[0];

            const scrollers = mayStartOn(event.target, touch.clientX);

            if (!scrollers) {
                return;
            }

            startScrollers = scrollers;
            startX = touch.clientX;
            startY = touch.clientY;
            startTime = Date.now();
            tracking = true;

        }
        catch (error) {
            cancel();
        }
    }

    function onTouchMove(event) {

        if (!tracking) {
            return;
        }

        if (!event.touches || event.touches.length !== 1) {
            cancel();
            return;
        }

        const touch = event.touches[0];
        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;

        /* Clearly an up/down scroll: leave it alone. */
        if (Math.abs(dy) > VERTICAL_CANCEL_PX && Math.abs(dy) > Math.abs(dx)) {
            cancel();
        }
    }

    function onTouchEnd(event) {

        if (!tracking) {
            return;
        }

        cancel();

        try {

            if (!event.changedTouches || event.changedTouches.length !== 1) {
                return;
            }

            if (event.touches && event.touches.length > 0) {
                return;
            }

            const now = Date.now();

            if (now - lastSwitch < COOLDOWN_MS) {
                return;
            }

            const touch = event.changedTouches[0];

            const dx = touch.clientX - startX;

            const direction = decide(
                dx,
                touch.clientY - startY,
                now - startTime,
                window.innerWidth
            );

            if (!direction || !handOffAllowed(startScrollers, dx)) {
                return;
            }

            /* Things may have changed during the drag (an item opened, a dialog appeared). */
            if (blocked() || selectionActive()) {
                return;
            }

            const target = step(AppSwitcher.current(), direction);

            if (!target) {
                return;
            }

            lastSwitch = now;

            AppSwitcher.show(target);

            /* Start the slide on the next frame, AFTER the one AppSwitcher.show() queued
               (it re-measures the new section there), so that measurement is taken
               before anything is moved and the new section is never seen un-slid. */
            requestAnimationFrame(() => slideIn(target, dx));

        }
        catch (error) {
            console.warn("[SwipeSections] Swipe ignored.", error);
        }
    }

    if (supported && typeof document !== "undefined") {

        const options = { capture: true, passive: true };

        document.addEventListener("touchstart", onTouchStart, options);
        document.addEventListener("touchmove", onTouchMove, options);
        document.addEventListener("touchend", onTouchEnd, options);
        document.addEventListener("touchcancel", cancel, options);
    }


    /*-------------------------------------------------------
      Public API
    -------------------------------------------------------*/

    return {

        supported,

        isEnabled: () => enabled,

        setEnabled(value) {

            enabled = !!value;

            try {
                localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
            }
            catch (error) {
                /* Not fatal: applies until the page is closed. */
            }

            cancel();
        },

        /* exposed for js tests */
        decide,
        step,
        ORDER

    };

})();
