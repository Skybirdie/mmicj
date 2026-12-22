/* =========================================================
   mmicj music attribution  (js/audioAttribution.js)

   When a slideshow has SEPARATE audio playing (its own attached track,
   or a track picked from the Music library) a tiny music-note icon
   appears at the bottom-left of the viewer, with the first few words of
   the credit beside it. After a few seconds the words fade away and
   only the quiet icon is left. Hover (mouse) or click / tap / Enter on
   the icon shows the complete credit in a small teal box.

   The overlay lives INSIDE the viewer element it is given (not <body>),
   so it still shows when the viewer is taken fullscreen, and it is
   removed with the viewer's own audio. It has no timers running once
   the words have faded, makes no network requests and stores nothing.

   The credit text may carry a few safe inline tags, written by the admin portal's
   attribution box: <b> <i> <sub> <sup> and <a href="https://...">, with & < >
   as &amp; &lt; &gt;. Anything else is shown as plain text, never as markup: the
   box is built from DOM nodes (createElement / createTextNode), never innerHTML,
   and a link must be http(s). Plain text with line breaks (the earlier format)
   still works unchanged.

   Usage (viewers call these; nothing else needs to):

       AudioAttribution.show(hostElement, text, key);
       AudioAttribution.hide(hostElement);

   - text: the full credit. Empty text means "nothing to show": any
     overlay already in that host is removed.
   - key:  identifies the audio source (an item id or track file). Calling
     show() again with the SAME key (play -> pause -> play) leaves the
     overlay alone instead of re-flashing the words.

   Look and position: css/audio-attribution.css.
   ========================================================= */
(function () {
    "use strict";

    if (window.AudioAttribution) return;

    var PREVIEW_WORDS = 4;      /* words shown beside the icon             */
    var PREVIEW_MS = 4000;      /* how long those words stay, then fade    */
    var HOVER_DELAY = 120;      /* ms before a mouse hover opens the box   */
    var LEAVE_DELAY = 160;      /* ms grace so the pointer can reach box   */

    var ICON_SVG =
        '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
        '<path d="M9 17.5V6.2l10-2v11.3" fill="none" stroke="currentColor" ' +
        'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<ellipse cx="6.7" cy="17.6" rx="2.7" ry="2.2" fill="currentColor"/>' +
        '<ellipse cx="16.7" cy="15.6" rx="2.7" ry="2.2" fill="currentColor"/>' +
        '</svg>';

    var states = new WeakMap();     /* host element -> overlay state */
    var uid = 0;

    function clean(value) {
        return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    }

    /* The full block keeps its line breaks (title / artist / licence...). */
    function block(value) {
        return String(value == null ? "" : value)
            .replace(/\r\n?/g, "\n")
            .replace(/[ \t]+/g, " ")
            .replace(/ ?\n ?/g, "\n")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
    }

    /* The credit as readable text: tags removed, entities decoded. */
    function toText(markup) {
        return String(markup == null ? "" : markup)
            .replace(/<\/?(?:b|i|sub|sup|a)(?: href="[^"]*")?>/g, "")
            .replace(/&(amp|lt|gt|quot);/g, function (m, e) {
                return { amp: "&", lt: "<", gt: ">", quot: "\"" }[e];
            });
    }

    function unescapeText(t) {
        return t.replace(/&(amp|lt|gt|quot);/g, function (m, e) {
            return { amp: "&", lt: "<", gt: ">", quot: "\"" }[e];
        });
    }

    /* markup -> a small tree: { t: "text", v } or { t: "el", tag, href, kids }.
       Only the five tags above are understood; a link needs an http(s) address.
       Unclosed tags are closed at the end; a stray closing tag is ignored. */
    function tree(markup) {
        var root = { kids: [] }, stack = [root];
        var re = /<(\/?)(b|i|sub|sup|a)((?: href="[^"]*")?)>|[^<]+|</g, m;
        var src = String(markup == null ? "" : markup);
        while ((m = re.exec(src))) {
            var top = stack[stack.length - 1];
            if (m[2] === undefined) {
                top.kids.push({ t: "text", v: unescapeText(m[0]) });
                continue;
            }
            var tag = m[2];
            if (m[1] === "/") {
                for (var i = stack.length - 1; i > 0; i--) {
                    if (stack[i].tag === tag) { stack.length = i; break; }
                }
                continue;
            }
            var href = "";
            if (tag === "a") {
                var h = /href="([^"]*)"/.exec(m[3] || "");
                href = h ? unescapeText(h[1]).trim() : "";
                if (!/^https?:\/\/[^\s"'<>]+$/i.test(href)) href = "";
            }
            var el = { t: "el", tag: tag, href: href, kids: [] };
            top.kids.push(el);
            stack.push(el);
        }
        return root.kids;
    }

    function build(nodes, parent) {
        nodes.forEach(function (n) {
            if (n.t === "text") { parent.appendChild(document.createTextNode(n.v)); return; }
            if (n.tag === "a" && !n.href) { build(n.kids, parent); return; }     /* a link without a safe address is just its words */
            var el = document.createElement(n.tag);
            if (n.tag === "a") {
                el.setAttribute("href", n.href);
                el.setAttribute("target", "_blank");
                el.setAttribute("rel", "noopener noreferrer");
            }
            build(n.kids, el);
            parent.appendChild(el);
        });
    }

    /* The first few words, with a trailing ellipsis when more follow. */
    function preview(text) {
        var words = clean(toText(text)).split(" ").filter(Boolean);
        if (!words.length) return "";
        if (words.length <= PREVIEW_WORDS) return words.join(" ");
        return words.slice(0, PREVIEW_WORDS).join(" ") + "\u2026";
    }

    function stopEvent(event) { event.stopPropagation(); }

    function destroy(state) {
        if (!state) return;
        window.clearTimeout(state.fadeTimer);
        window.clearTimeout(state.showTimer);
        window.clearTimeout(state.hideTimer);
        document.removeEventListener("pointerdown", state.onOutside, true);
        document.removeEventListener("keydown", state.onKey, true);
        if (state.el && state.el.parentNode) state.el.parentNode.removeChild(state.el);
    }

    function hide(host) {
        if (!host) return;
        var state = states.get(host);
        if (!state) return;
        destroy(state);
        states.delete(host);
    }

    function show(host, text, key) {
        if (!host) return null;

        var full = block(text);
        if (!full) { hide(host); return null; }

        var existing = states.get(host);
        if (existing && existing.el.isConnected && existing.key === (key || full)) {
            return existing.el;     /* same source resumed: leave as is */
        }
        hide(host);

        var id = "audioAttrib" + (++uid);
        var state = { key: key || full, pinned: false, open: false };

        var root = document.createElement("div");
        root.className = "audio-attrib";

        var button = document.createElement("button");
        button.type = "button";
        button.className = "audio-attrib-icon";
        button.setAttribute("aria-label", "Music credit");
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-describedby", id);
        button.innerHTML = ICON_SVG;

        var words = document.createElement("span");
        words.className = "audio-attrib-preview";
        words.textContent = preview(full);

        var box = document.createElement("div");
        box.className = "audio-attrib-box";
        box.id = id;
        box.setAttribute("role", "tooltip");
        build(tree(full), box);

        root.appendChild(button);
        root.appendChild(words);
        root.appendChild(box);

        /* Nothing here may reach the viewer underneath (tap to
           play/pause, zoom, swipe...). */
        ["click", "pointerdown", "mousedown", "touchstart", "dblclick"].forEach(function (name) {
            root.addEventListener(name, stopEvent);
        });

        function setOpen(open) {
            state.open = open;
            root.classList.toggle("is-open", open);
            button.setAttribute("aria-expanded", open ? "true" : "false");
            if (!open) state.pinned = false;
        }

        function scheduleHide() {
            window.clearTimeout(state.hideTimer);
            state.hideTimer = window.setTimeout(function () {
                if (!state.pinned) setOpen(false);
            }, LEAVE_DELAY);
        }

        /* Mouse hover opens it; touch and pen use click (a tap also
           fires compatibility mouse events, which would open and
           instantly close the box). */
        function hoverIn(event) {
            if (event.pointerType !== "mouse") return;
            window.clearTimeout(state.hideTimer);
            window.clearTimeout(state.showTimer);
            if (state.open) return;
            state.showTimer = window.setTimeout(function () { setOpen(true); }, HOVER_DELAY);
        }
        function hoverOut(event) {
            if (event.pointerType !== "mouse") return;
            window.clearTimeout(state.showTimer);
            if (state.open && !state.pinned) scheduleHide();
        }
        button.addEventListener("pointerenter", hoverIn);
        button.addEventListener("pointerleave", hoverOut);
        box.addEventListener("pointerenter", function (event) {
            if (event.pointerType === "mouse") window.clearTimeout(state.hideTimer);
        });
        box.addEventListener("pointerleave", hoverOut);

        button.addEventListener("click", function (event) {
            event.preventDefault();
            if (state.open && state.pinned) {
                setOpen(false);
            } else {
                window.clearTimeout(state.showTimer);
                window.clearTimeout(state.hideTimer);
                setOpen(true);
                state.pinned = true;
            }
        });

        state.onOutside = function (event) {
            if (state.open && !root.contains(event.target)) setOpen(false);
        };
        state.onKey = function (event) {
            if (event.key === "Escape" && state.open) {
                /* Close only the box; the viewer must stay open. */
                event.stopPropagation();
                setOpen(false);
            }
        };
        document.addEventListener("pointerdown", state.onOutside, true);
        document.addEventListener("keydown", state.onKey, true);

        /* The words fade after a few seconds; the icon stays. */
        state.fadeTimer = window.setTimeout(function () {
            root.classList.add("is-quiet");
        }, PREVIEW_MS);

        state.el = root;
        states.set(host, state);
        host.appendChild(root);
        return root;
    }

    /* Escape support for viewers whose own capture-phase Escape handler
       runs first (the slideshow viewer): closes an open credit box and
       reports whether it did, so the viewer itself can stay open. */
    function closeIfOpen(host) {
        var state = host && states.get(host);
        if (!state || !state.open) return false;
        state.el.classList.remove("is-open");
        state.el.querySelector(".audio-attrib-icon").setAttribute("aria-expanded", "false");
        state.open = false;
        state.pinned = false;
        return true;
    }

    window.AudioAttribution = {
        show: show,
        hide: hide,
        preview: preview,
        toText: toText,
        tree: tree,
        closeIfOpen: closeIfOpen
    };
})();
