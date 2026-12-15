"use strict";

window.SettingsPanel=(function(){
    const api={};
    let root=null;

    /* The button's words follow the browser's real fullscreen state, read at the moment they are
       needed. UI.isFullscreen() is only updated by the fullscreenchange listener in js/ui.js, which
       had not run yet when this button re-read it right after a click, so the words lagged one
       change behind ("Enter fullscreen" stayed after entering). The toggle itself exits whenever
       document.fullscreenElement is set, so this uses the same test and always matches what a tap does. */
    function syncFullscreenLabel(){
        if(!root)return;
        const b=root.querySelector("#srFullscreenButton");
        if(b)b.textContent=document.fullscreenElement?"Exit fullscreen":"Enter fullscreen";
    }

    function ensure(){
        if(root)return root;
        root=document.createElement("div");
        root.id="srSettingsPanel";
        root.className="sr-settings-panel hidden";
        root.innerHTML=`
          <div class="sr-settings-backdrop" data-close="1"></div>
          <section class="sr-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="srSettingsTitle">
            <div class="sr-settings-header">
              <h2 id="srSettingsTitle">Settings</h2>
              <button type="button" class="sr-settings-close" aria-label="Close settings">×</button>
            </div>
            <div class="sr-settings-body">
              <section class="sr-setting-group" aria-labelledby="srGroupAppearance">
                <h3 class="sr-setting-group-title" id="srGroupAppearance">Appearance</h3>
                <label class="sr-setting-row"><span>Dark theme</span><input id="srSettingTheme" type="checkbox"></label>
              </section>

              <section class="sr-setting-group" aria-labelledby="srGroupReading">
                <h3 class="sr-setting-group-title" id="srGroupReading">Reading</h3>
                <label class="sr-setting-row"><span>Remember reading position</span><input id="srSettingRemember" type="checkbox"></label>
                <label class="sr-setting-row"><span>Remember zoom</span><input id="srSettingZoom" type="checkbox"></label>
                <label class="sr-setting-row"><span>Page edges (book thickness)</span><input id="srSettingBookStack" type="checkbox"></label>
              </section>

              <section class="sr-setting-group" aria-labelledby="srGroupSound">
                <h3 class="sr-setting-group-title" id="srGroupSound">Sound</h3>
                <label class="sr-setting-row"><span>Page-turn sound</span><input id="srSettingSound" type="checkbox"></label>
                <label class="sr-setting-row sr-setting-range"><span>Sound volume</span><input id="srSettingVolume" type="range" min="0" max="1" step="0.05"></label>
              </section>

              <section class="sr-setting-group" aria-labelledby="srGroupMedia">
                <h3 class="sr-setting-group-title" id="srGroupMedia">Videos &amp; Images/Graphics</h3>
                <label class="sr-setting-row">
                  <span>Continue media playback in background</span>
                  <input id="srSettingBackgroundMedia" type="checkbox">
                </label>
              </section>

              <section class="sr-setting-group" id="srSwipeGroup" aria-labelledby="srGroupNavigation" hidden>
                <h3 class="sr-setting-group-title" id="srGroupNavigation">Navigation</h3>
                <label class="sr-setting-row"><span>Swipe between sections</span><input id="srSettingSwipe" type="checkbox"></label>
              </section>

              <section class="sr-setting-group" id="srListenGroup" aria-labelledby="srGroupListen">
                <h3 class="sr-setting-group-title" id="srGroupListen">Text to Speech</h3>
                <label class="sr-setting-row" id="srSettingListenRow">
                  <span>Show Listen (read aloud) button</span>
                  <input id="srSettingListen" type="checkbox">
                </label>
                <div id="srListenRows" hidden>
                  <label class="sr-setting-row sr-setting-range"><span id="srListenRateLabel">Listen speed</span><input id="srSettingListenRate" type="range" min="0.6" max="1.8" step="0.1"></label>
                  <label class="sr-setting-row sr-setting-select"><span>Listen voice</span><select id="srSettingListenVoice"></select></label>
                </div>
              </section>

              <section class="sr-setting-group sr-setting-group-device" aria-labelledby="srGroupDevice">
                <h3 class="sr-setting-group-title" id="srGroupDevice">Device</h3>
                <p id="srSoundCheckTip" class="sr-soundcheck-tip">For a fair test, turn your device volume up and make sure the right speaker is selected.</p>
                <button type="button" id="srSoundCheckButton" class="sr-settings-action sr-soundcheck-button">Test sounds</button>
                <div id="srSoundCheckBox" hidden></div>
                <button type="button" id="srFullscreenButton" class="sr-settings-action">Enter fullscreen</button>
              </section>
            </div>
          </section>`;
        document.body.appendChild(root);

        root.querySelector(".sr-settings-close").onclick=api.hide;
        root.querySelector(".sr-settings-backdrop").onclick=api.hide;
        root.querySelector("#srSettingTheme").onchange=()=>{
            const dark=root.querySelector("#srSettingTheme").checked;
            document.documentElement.dataset.theme=dark?"dark":"light";
            const meta=document.querySelector('meta[name="theme-color"]');
            if(meta)meta.content=dark?"#181b20":"#ffffff";
            StorageManager.setTheme(dark?"dark":"light");
        };
        root.querySelector("#srSettingRemember").onchange=()=>{
            SkyReader.settings.rememberReading=root.querySelector("#srSettingRemember").checked;
            StorageManager.saveSettings();
        };
        root.querySelector("#srSettingZoom").onchange=()=>{
            SkyReader.settings.rememberZoom=root.querySelector("#srSettingZoom").checked;
            StorageManager.saveSettings();
        };
        root.querySelector("#srSettingSound").onchange=()=>{
            const enabled=root.querySelector("#srSettingSound").checked;
            if(window.AudioController){
                if(enabled)AudioController.unmute(); else AudioController.mute();
            }
            StorageManager.setMuted(!enabled);
        };

        root.querySelector("#srSettingBookStack").onchange=()=>{
            if(window.BookStack){
                BookStack.setEnabled(root.querySelector("#srSettingBookStack").checked);
            }
        };


        root.querySelector("#srSettingBackgroundMedia").onchange=()=>{
            if(window.MediaManager){
                MediaManager.setBackgroundPlayback(
                    root.querySelector("#srSettingBackgroundMedia").checked
                );
            }
        };

        /* Swipe between sections (js/swipeSections.js); the row only shows on touch devices */
        root.querySelector("#srSettingSwipe").onchange=()=>{
            if(window.SwipeSections){
                SwipeSections.setEnabled(root.querySelector("#srSettingSwipe").checked);
            }
        };

        root.querySelector("#srSettingListen").onchange=()=>{
            if(window.ReadAloud&&ReadAloud.setButtonVisible){
                ReadAloud.setButtonVisible(root.querySelector("#srSettingListen").checked);
            }
        };

        root.querySelector("#srSettingVolume").oninput=event=>{
            const value=Number(event.target.value);
            if(window.AudioController)AudioController.setVolume(value);
            StorageManager.setVolume(value);
        };
        /* "Test sounds": runs every sound test by itself and builds a report to copy (js/soundCheck.js) */
        root.querySelector("#srSoundCheckButton").onclick=async()=>{
            const b=root.querySelector("#srSoundCheckButton");
            if(!window.SoundCheck||b.disabled)return;
            b.disabled=true;
            b.textContent="Testing sounds...";
            try{await SoundCheck.run(root.querySelector("#srSoundCheckBox"));}
            finally{b.disabled=false;b.textContent="Test sounds again";}
        };
        root.querySelector("#srSettingListenRate").oninput=event=>{
            const v=ReadAloud.setRate(event.target.value);
            root.querySelector("#srListenRateLabel").textContent="Listen speed ("+v.toFixed(1)+"\u00D7)";
        };
        root.querySelector("#srSettingListenRate").onchange=()=>ReadAloud.preview();
        root.querySelector("#srSettingListenVoice").onchange=event=>{
            ReadAloud.setVoice(event.target.value);
            ReadAloud.preview();
        };
        if(window.ReadAloud)ReadAloud.onVoices(()=>fillListen(root));
        root.querySelector("#srFullscreenButton").onclick=async()=>{
            if(typeof UI!=="undefined" && UI.toggleFullscreen){
                await UI.toggleFullscreen();
                /* Video / Slideshow fullscreen a single viewer element,
                   which cannot paint this body-level dialog. Close it so
                   it does not reappear when fullscreen ends. */
                if(document.fullscreenElement && document.fullscreenElement!==document.documentElement){
                    api.hide();
                }
                api.sync();
            }
        };
        /* Esc, a viewer's own fullscreen button, or leaving by any other route also changes the state */
        document.addEventListener("fullscreenchange",syncFullscreenLabel);
        return root;
    }

    /* The "Text to Speech" title only shows while at least one of its rows does (neither shows on a browser that cannot speak) */
    function syncListenGroup(el){
        const group=el.querySelector("#srListenGroup"),row=el.querySelector("#srSettingListenRow"),box=el.querySelector("#srListenRows");
        if(group&&row&&box)group.hidden=row.style.display==="none"&&box.hidden;
    }

    /* Listen (read-aloud) controls: only shown when this browser can speak */
    function fillListen(el){
        const box=el.querySelector("#srListenRows");
        if(!box)return;
        if(!window.ReadAloud||!ReadAloud.supported){box.hidden=true;syncListenGroup(el);return;}
        box.hidden=false;
        syncListenGroup(el);
        const s=ReadAloud.getSettings();
        el.querySelector("#srSettingListenRate").value=s.rate;
        el.querySelector("#srListenRateLabel").textContent="Listen speed ("+Number(s.rate).toFixed(1)+"\u00D7)";
        const sel=el.querySelector("#srSettingListenVoice");
        const lang=(navigator.language||"en").toLowerCase().split("-")[0];
        const rank=v=>String(v.lang||"").toLowerCase().startsWith(lang)?0:1;
        const list=ReadAloud.voices().slice().sort((a,b)=>rank(a)-rank(b)||String(a.name).localeCompare(String(b.name)));
        sel.textContent="";
        const first=document.createElement("option");
        first.value="";first.textContent="Device default";
        sel.appendChild(first);
        for(const v of list){
            const o=document.createElement("option");
            o.value=v.uri;
            o.textContent=v.name+" ("+v.lang+(v.local?"":", online")+")";
            sel.appendChild(o);
        }
        sel.value=s.voice;
        if(sel.value!==s.voice)sel.value="";
    }

    api.sync=function(){
        const el=ensure();
        const settings=SkyReader.settings||{};
        const state={theme:settings.theme||"light", muted:window.AudioController?AudioController.isMuted():false, volume:window.AudioController?AudioController.volume():0.35};
        el.querySelector("#srSettingTheme").checked=state.theme==="dark";
        el.querySelector("#srSettingRemember").checked=settings.rememberReading!==false;
        el.querySelector("#srSettingZoom").checked=settings.rememberZoom!==false;
        el.querySelector("#srSettingSound").checked=window.AudioController?!AudioController.isMuted():state.muted!==true;
        el.querySelector("#srSettingVolume").value=window.AudioController?AudioController.volume():state.volume;

el.querySelector("#srSettingBookStack").checked=window.BookStack?BookStack.isEnabled():false;

el.querySelector("#srSettingBackgroundMedia").checked =
    window.MediaManager
        ? MediaManager.getBackgroundPlayback()
        : false;

        const swipeOk=!!(window.SwipeSections&&SwipeSections.supported);
        el.querySelector("#srSwipeGroup").hidden=!swipeOk;      /* no row on devices without a touch screen */
        el.querySelector("#srSettingSwipe").checked=swipeOk?SwipeSections.isEnabled():true;

        el.querySelector("#srSoundCheckTip").style.display=window.SoundCheck?"":"none";
        el.querySelector("#srSoundCheckButton").style.display=window.SoundCheck?"":"none";       /* no button if the check script did not load */
        const listenOk=!!(window.ReadAloud&&ReadAloud.supported&&ReadAloud.isButtonVisible);
        el.querySelector("#srSettingListenRow").style.display=listenOk?"":"none";      /* no row on browsers that cannot speak */
        el.querySelector("#srSettingListen").checked=listenOk?ReadAloud.isButtonVisible():false;

        fillListen(el);
        syncFullscreenLabel();
    };

    api.show=function(){
        const el=ensure();
        api.sync();
        el.classList.remove("hidden");
        requestAnimationFrame(()=>el.classList.add("visible"));
    };

    api.hide=function(){
        if(!root)return;
        root.classList.remove("visible");
        root.classList.add("hidden");
    };

    api.toggle=function(){
        if(root && root.classList.contains("visible"))api.hide();
        else api.show();
    };

    return api;
})();
