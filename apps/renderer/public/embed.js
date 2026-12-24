/*!
 * Fobu Embed – Formulare auf beliebigen Webseiten einbinden.
 *
 *   <script src="https://IHRE-DOMAIN/embed.js" async></script>
 *
 *   Inline (wächst mit):   <div data-fobu="workshop"></div>
 *   Popup per Knopf:       <button data-fobu-popup="workshop">Jetzt anmelden</button>
 *   Seitenleiste:          <button data-fobu-slider="feedback">Feedback</button>
 *
 * Optional: data-fobu-params="quelle=website&kurs=AG"  (Hidden Fields / Vorbelegung)
 * Ereignis: das Element feuert „fobu:submitted“ nach dem Absenden.
 */
(function () {
  "use strict";
  if (window.__fobuEmbed) return;
  window.__fobuEmbed = true;

  var script = document.currentScript || document.querySelector('script[src*="embed.js"]');
  var base = new URL(script ? script.src : location.href).origin;
  var frames = {};
  var seq = 0;

  function formUrl(ref, params, fid) {
    var u = /^https?:\/\//.test(ref) ? new URL(ref) : new URL("/f/" + encodeURIComponent(ref), base);
    if (params) new URLSearchParams(params).forEach(function (v, k) { u.searchParams.set(k, v); });
    u.searchParams.set("embed", "1");
    u.searchParams.set("fid", fid);
    return u;
  }

  function makeFrame(el, ref, mode) {
    var fid = "f" + ++seq + Math.random().toString(36).slice(2, 7);
    var url = formUrl(ref, el.getAttribute("data-fobu-params"), fid);
    var iframe = document.createElement("iframe");
    iframe.src = url.toString();
    iframe.title = el.getAttribute("data-fobu-title") || "Formular";
    iframe.setAttribute("loading", mode === "inline" ? "lazy" : "eager");
    iframe.setAttribute("allow", "clipboard-write");
    iframe.style.cssText = "display:block;width:100%;border:0;background:transparent;" + (mode === "inline" ? "height:" + (el.getAttribute("data-fobu-height") || "480") + "px;" : "height:100%;");
    frames[fid] = { iframe: iframe, el: el, origin: url.origin, mode: mode };
    return iframe;
  }

  /* ---------- Overlay (Popup & Slider) ---------- */
  var styleAdded = false;
  function addStyle() {
    if (styleAdded) return;
    styleAdded = true;
    var css =
      ".fobu-ov{position:fixed;inset:0;z-index:2147483000;background:rgba(15,18,25,.55);display:flex;align-items:center;justify-content:center;animation:fobu-fade .2s}" +
      ".fobu-box{position:relative;width:min(720px,100vw - 24px);height:min(860px,100vh - 24px);background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35)}" +
      ".fobu-ov.fobu-slider{justify-content:flex-end;align-items:stretch}" +
      ".fobu-slider .fobu-box{width:min(480px,100vw);height:100vh;border-radius:0;animation:fobu-in .25s ease-out}" +
      ".fobu-x{position:absolute;top:8px;right:8px;z-index:2;width:36px;height:36px;border:0;border-radius:50%;background:rgba(0,0,0,.6);color:#fff;font:600 20px/1 system-ui;cursor:pointer}" +
      ".fobu-x:focus-visible{outline:3px solid #fff;outline-offset:2px}" +
      "@keyframes fobu-fade{from{opacity:0}}@keyframes fobu-in{from{transform:translateX(100%)}}" +
      "@media (prefers-reduced-motion:reduce){.fobu-ov,.fobu-slider .fobu-box{animation:none}}";
    var s = document.createElement("style");
    s.textContent = css;
    document.head.appendChild(s);
  }

  function openOverlay(trigger, ref, mode) {
    addStyle();
    var ov = document.createElement("div");
    ov.className = "fobu-ov" + (mode === "slider" ? " fobu-slider" : "");
    var box = document.createElement("div");
    box.className = "fobu-box";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", trigger.getAttribute("data-fobu-title") || trigger.textContent.trim() || "Formular");
    var close = document.createElement("button");
    close.className = "fobu-x";
    close.type = "button";
    close.setAttribute("aria-label", "Schließen");
    close.textContent = "×";
    var iframe = makeFrame(trigger, ref, mode);
    var fid = Object.keys(frames).filter(function (k) { return frames[k].iframe === iframe; })[0];
    box.appendChild(close);
    box.appendChild(iframe);
    ov.appendChild(box);
    var prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.appendChild(ov);
    close.focus();

    function shut() {
      delete frames[fid];
      document.removeEventListener("keydown", onKey, true);
      ov.remove();
      document.documentElement.style.overflow = prevOverflow;
      trigger.focus();
    }
    function onKey(e) {
      if (e.key === "Escape") shut();
      // Fokus im Dialog halten: Schließen-Knopf ↔ Formular
      if (e.key === "Tab" && document.activeElement === close && e.shiftKey) {
        e.preventDefault();
        iframe.focus();
      }
    }
    frames[fid].close = shut;
    close.addEventListener("click", shut);
    ov.addEventListener("click", function (e) { if (e.target === ov) shut(); });
    document.addEventListener("keydown", onKey, true);
  }

  /* ---------- Nachrichten aus dem Formular ---------- */
  window.addEventListener("message", function (e) {
    var d = e.data;
    if (!d || d.source !== "fobu" || !frames[d.fid]) return;
    var f = frames[d.fid];
    if (e.origin !== f.origin || e.source !== f.iframe.contentWindow) return;
    if (d.type === "height" && f.mode === "inline" && typeof d.height === "number") {
      f.iframe.style.height = Math.max(120, Math.min(d.height, 20000)) + "px";
    } else if (d.type === "submitted") {
      f.el.dispatchEvent(new CustomEvent("fobu:submitted", { bubbles: true, detail: { waitlisted: !!d.waitlisted } }));
    } else if (d.type === "escape" && f.close) {
      f.close();
    } else if (d.type === "redirect" && typeof d.url === "string" && /^https?:\/\//i.test(d.url)) {
      location.assign(d.url);
    }
  });

  function init(root) {
    (root || document).querySelectorAll("[data-fobu]:not([data-fobu-ready])").forEach(function (el) {
      el.setAttribute("data-fobu-ready", "");
      el.appendChild(makeFrame(el, el.getAttribute("data-fobu"), "inline"));
    });
    (root || document).querySelectorAll("[data-fobu-popup]:not([data-fobu-ready]),[data-fobu-slider]:not([data-fobu-ready])").forEach(function (el) {
      el.setAttribute("data-fobu-ready", "");
      var slider = el.hasAttribute("data-fobu-slider");
      el.addEventListener("click", function (ev) {
        ev.preventDefault();
        openOverlay(el, el.getAttribute(slider ? "data-fobu-slider" : "data-fobu-popup"), slider ? "slider" : "popup");
      });
    });
  }

  window.Fobu = { init: init };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { init(); });
  else init();
})();
