/* pf-lang.js — Español / English en vivo para los juegos de PF Juegos.
 * Traduce lo que se ve (textos de la página, títulos, placeholders), lo que se dibuja en
 * canvas (fillText) y lo que se dice con voz (speechSynthesis), usando un diccionario
 * { 'texto en español': 'English text' } cargado antes en window.PFL_DICT (o PFL.add()).
 * Modos: 'es', 'en' y 'both' (Los dos: español grande y debajo el inglés más chico; la voz
 * dice las dos). Se cambia en cualquier momento sin reiniciar el juego.
 * Patrones con variables: 'Turno de {0}': '{0}\'s turn'.
 * Teclas del control: rojo = ES, verde = EN, amarillo = Los dos, azul = repetir en el otro idioma.
 * Config opcional antes de cargar: window.PFL_CFG = { top, right, left, bottom, center, hide, noCanvas, noVoice }.
 * Escrito sin ?. ni ?? ni flechas para los navegadores viejos de las teles. */
(function () {
  'use strict';
  var CFG = window.PFL_CFG || {};
  var KEY = 'pf-lang';
  var L = 'A-Za-zÀ-ɏ';
  var RE_HAS = new RegExp('[' + L + ']{2}');
  var RE_PRE = new RegExp('^[^' + L + '¿¡]*');
  var RE_SUF = new RegExp('[^' + L + '?!.…)]*$');
  var exact = {}, lower = {}, pats = [], cache = {}, listeners = [], missing = {};
  var lang = 'es', lastSaid = null, bar = null, toastEl = null, toastT = 0;

  function norm(s) { return String(s).replace(/\s+/g, ' ').replace(/^ | $/g, ''); }
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function add(d) {
    if (!d) return;
    for (var k in d) {
      if (!d.hasOwnProperty(k)) continue;
      var nk = norm(k), v = d[k];
      if (/\{\d\}/.test(nk)) {
        var parts = nk.split(/\{(\d)\}/), src = '^', order = [];
        for (var i = 0; i < parts.length; i++) {
          if (i % 2) { src += '(.+?)'; order.push(+parts[i]); } else src += escRe(parts[i]);
        }
        pats.push({ re: new RegExp(src + '$', 'i'), order: order, en: v, fixed: nk.replace(/\{\d\}/g, '').length });
      } else { exact[nk] = v; lower[nk.toLowerCase()] = v; }
    }
    pats.sort(function (a, b) { return b.fixed - a.fixed; });
    cache = {};
  }

  function caseLike(src, out) {
    if (src.length > 1 && src === src.toUpperCase() && src !== src.toLowerCase()) return out.toUpperCase();
    var c = src.replace(/^[^A-Za-zÀ-ɏ]+/, '').charAt(0), o = out.charAt(0);
    if (c && c === c.toLowerCase() && c !== c.toUpperCase() && o === o.toUpperCase() && out.length > 1 && out.charAt(1) === out.charAt(1).toLowerCase()) return o.toLowerCase() + out.slice(1);
    return out;
  }

  function core(s) {
    if (exact.hasOwnProperty(s)) return exact[s];
    var lw = s.toLowerCase();
    if (lower.hasOwnProperty(lw)) return caseLike(s, lower[lw]);
    for (var i = 0; i < pats.length; i++) {
      var m = pats[i].re.exec(s);
      if (m) {
        var out = pats[i].en, p = pats[i];
        for (var j = 0; j < p.order.length; j++) {
          var val = m[j + 1], tv = en(val);
          out = out.split('{' + p.order[j] + '}').join(tv == null ? val : tv);
        }
        return caseLike(s, out);
      }
    }
    return null;
  }

  // Devuelve la traducción al inglés de un texto en español, o null si no está en el diccionario.
  function en(s) {
    if (s == null) return null;
    s = String(s);
    if (cache.hasOwnProperty(s)) return cache[s];
    var r = null, t = norm(s);
    if (RE_HAS.test(t)) {
      r = core(t);
      if (r == null) {
        var pre = RE_PRE.exec(t)[0], rest = t.slice(pre.length), suf = RE_SUF.exec(rest)[0], c = rest.slice(0, rest.length - suf.length);
        if (c && (pre || suf)) { var rc = core(c); if (rc != null) r = pre + rc + suf; }
      }
      if (r != null && t !== s) { var lead = /^\s*/.exec(s)[0], trail = /\s*$/.exec(s)[0]; r = lead + r + trail; }
      if (r == null) missing[t] = 1;
    }
    cache[s] = r;
    return r;
  }

  function main() { return lang === 'en' ? 'en' : 'es'; }
  // Texto en el idioma principal actual (para usar desde el juego).
  function t(es, enTxt) { if (lang !== 'en') return es; if (enTxt != null) return enTxt; var r = en(es); return r == null ? es : r; }

  /* ---------- Página (DOM) ---------- */
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, NOSCRIPT: 1, CODE: 1, svg: 1 };
  function skipEl(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentNode) {
      if (SKIP[n.nodeName] || n.isContentEditable || (n.hasAttribute && n.hasAttribute('data-pfl-skip'))) return true;
      if (n.className && typeof n.className === 'string' && n.className.indexOf('pfl2') >= 0) return true;
    }
    return false;
  }
  // En "Los dos" la traducción va una sola vez por bloque (párrafo, botón, título), debajo,
  // aunque la frase esté partida en negritas u otros pedacitos.
  function container(tn) {
    var el = tn.parentNode;
    while (el && el !== document.body && el.parentNode) {
      var d = '';
      try { d = getComputedStyle(el).display; } catch (e) {}
      if (d && (d.indexOf('inline') !== 0 || d === 'inline-block' || d === 'inline-flex' || d === 'inline-grid')) break;
      el = el.parentNode;
    }
    return el;
  }
  var dirty = [];
  function doText(tn) {
    if (!tn.parentNode || skipEl(tn.parentNode)) return;
    var cur = tn.nodeValue;
    if (tn.__pflSet !== cur) { tn.__pflEs = cur; }
    var es = tn.__pflEs, tr = en(es), want = es, opt = tn.parentNode.nodeName === 'OPTION';
    if (tr != null && lang === 'en') want = tr;
    if (tr != null && lang === 'both' && opt) want = norm(es) + ' / ' + norm(tr);
    if (cur !== want) { tn.__pflSet = want; tn.nodeValue = want; } else tn.__pflSet = cur;
    if (lang === 'both' && !opt && (tr != null || tn.__pflC)) {
      var c = container(tn);
      tn.__pflC = c;
      if (c && !c.__pflDirty) { c.__pflDirty = 1; dirty.push(c); }
    }
  }
  function flush() {
    var list = dirty; dirty = [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i]; c.__pflDirty = 0;
      var full = '', parts = [], any = false;
      if (lang === 'both' && c.parentNode) {
        var w = document.createTreeWalker(c, 4, null, false), n;
        while ((n = w.nextNode())) {
          if (!n.parentNode || skipEl(n.parentNode)) continue;
          if (container(n) !== c) continue;
          var es = n.__pflEs != null && n.__pflSet === n.nodeValue ? n.__pflEs : n.nodeValue;
          if (!/\S/.test(es)) continue;
          full += es;
          var tr = en(es);
          if (tr != null) any = true;
          parts.push(tr != null ? norm(tr) : norm(es));
        }
      }
      var txt = '';
      if (any) { var whole = en(full); txt = whole != null ? norm(whole) : parts.join(' ').replace(/ ([,.;:!?)])/g, '$1'); }
      if (txt && norm(txt) === norm(full)) txt = '';
      var sub = c.__pflSub;
      if (txt) {
        if (!sub || sub.parentNode !== c) { sub = document.createElement('span'); sub.className = 'pfl2'; c.__pflSub = sub; }
        if (sub.textContent !== txt) sub.textContent = txt;
        if (sub.parentNode !== c || sub !== c.lastChild) c.appendChild(sub);
      } else if (sub) { if (sub.parentNode) sub.parentNode.removeChild(sub); c.__pflSub = null; }
    }
  }
  function clearSubs() {
    var subs = document.querySelectorAll('.pfl2');
    for (var i = 0; i < subs.length; i++) if (subs[i].parentNode) { subs[i].parentNode.__pflSub = null; subs[i].parentNode.removeChild(subs[i]); }
  }
  var ATTRS = ['placeholder', 'title', 'aria-label'];
  function doAttrs(el) {
    if (skipEl(el)) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i];
      if (!el.hasAttribute(a)) continue;
      var v = el.getAttribute(a), k = 'data-pfl-' + a;
      if (el.getAttribute(k + '-set') !== v) el.setAttribute(k, v);
      var es = el.getAttribute(k), tr = en(es);
      var want = tr == null || lang === 'es' ? es : lang === 'en' ? tr : es + ' / ' + tr;
      el.setAttribute(k + '-set', want);
      if (v !== want) el.setAttribute(a, want);
    }
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    if (root.nodeType === 1) { if (skipEl(root)) return; doAttrs(root); }
    var w = document.createTreeWalker(root, 5, null, false), n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }
  var titleEs = null, titleSet = null;
  function doTitle() {
    if (document.title !== titleSet) titleEs = document.title;
    var tr = en(titleEs), want = tr == null || lang === 'es' ? titleEs : lang === 'en' ? tr : titleEs + ' · ' + tr;
    titleSet = want; if (document.title !== want) document.title = want;
  }
  var obs = null, busy = false;
  function observe() {
    if (obs || !window.MutationObserver) return;
    obs = new MutationObserver(function (list) {
      if (busy) return; busy = true;
      try {
        for (var i = 0; i < list.length; i++) {
          var m = list[i];
          if (m.type === 'characterData') doText(m.target);
          else if (m.type === 'attributes') doAttrs(m.target);
          else for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
        }
        flush();
      } finally { busy = false; }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  function refresh() { busy = true; try { if (lang !== 'both') clearSubs(); walk(document.body); flush(); doTitle(); } finally { busy = false; } }

  /* ---------- Canvas ---------- */
  function canvasText(s) {
    if (lang === 'es' || typeof s !== 'string') return s;
    var tr = en(s);
    if (tr == null) return s;
    if (lang === 'en') return tr;
    return (s.length + tr.length <= 24) ? s + ' · ' + tr : s;
  }
  if (!CFG.noCanvas && window.CanvasRenderingContext2D) {
    var P = CanvasRenderingContext2D.prototype;
    ['fillText', 'strokeText', 'measureText'].forEach(function (fn) {
      var o = P[fn]; if (!o) return;
      P[fn] = function (s) { if (lang !== 'es' && typeof s === 'string') { var a = Array.prototype.slice.call(arguments); a[0] = canvasText(s); return o.apply(this, a); } return o.apply(this, arguments); };
    });
  }

  /* ---------- Voz ---------- */
  var SS = window.speechSynthesis, ssSpeak = null;
  function voiceFor(l) {
    if (!SS) return null;
    var vs = SS.getVoices() || [], best = null, sc = -1;
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i], vl = (v.lang || '').replace('_', '-').toLowerCase();
      if (vl.indexOf(l) !== 0) continue;
      var s = 1;
      if (l === 'en' && (vl === 'en-us' || vl === 'en-gb')) s += 2;
      if (l === 'es' && (vl === 'es-ar' || vl === 'es-419' || vl === 'es-us' || vl === 'es-mx')) s += 2;
      if (/google|natural|neural|premium|enhanced|siri/i.test(v.name)) s += 3;
      if (s > sc) { sc = s; best = v; }
    }
    return best;
  }
  function clone(u, text, l) {
    var c = new SpeechSynthesisUtterance(text);
    c.rate = u.rate; c.pitch = u.pitch; c.volume = u.volume;
    c.lang = l === 'en' ? 'en-US' : (u.lang && u.lang.indexOf('es') === 0 ? u.lang : 'es-AR');
    var v = l === 'es' && u.voice && (u.voice.lang || '').indexOf('es') === 0 ? u.voice : voiceFor(l);
    if (v) c.voice = v;
    return c;
  }
  if (!CFG.noVoice && SS && SS.speak && window.SpeechSynthesisUtterance) {
    ssSpeak = SS.speak.bind(SS);
    try {
      SS.speak = function (u) {
        if (!u || u.__pfl) return ssSpeak(u);
        var es = u.text, tr = en(es);
        if (tr != null) lastSaid = { es: es, en: tr, u: u };
        if (tr == null || lang === 'es' || norm(tr) === norm(es)) return ssSpeak(u);
        if (lang === 'both') { var a = clone(u, es, 'es'); a.__pfl = 1; ssSpeak(a); }
        u.text = tr; u.lang = 'en-US';
        var v = voiceFor('en'); if (v) u.voice = v;
        u.__pfl = 1;
        return ssSpeak(u);
      };
    } catch (e) { ssSpeak = null; }
  }
  // Repite la última frase dicha en el otro idioma (o en los dos) y muestra su texto.
  function sayOther() {
    if (!lastSaid) { toast(lang === 'en' ? 'Nothing to repeat yet' : 'Todavía no hay nada para repetir'); return; }
    var other = lang === 'en' ? 'es' : 'en', txt = other === 'en' ? lastSaid.en : lastSaid.es;
    toast((other === 'en' ? '🇬🇧 ' : '🇦🇷 ') + txt + (lang === 'both' ? '' : ''));
    if (!ssSpeak) return;
    SS.cancel();
    if (lang === 'both') { var a = clone(lastSaid.u, lastSaid.es, 'es'); a.__pfl = 1; ssSpeak(a); }
    var b = clone(lastSaid.u, txt, lang === 'both' ? 'en' : other); b.__pfl = 1; ssSpeak(b);
  }
  // Para que el juego diga algo directamente en los dos idiomas: PFL.say('Hola', 'Hello')
  function say(es, enTxt, opts) {
    if (!SS || !window.SpeechSynthesisUtterance) return;
    var u = new SpeechSynthesisUtterance(es); opts = opts || {};
    u.rate = opts.rate || 1; u.pitch = opts.pitch || 1; u.lang = 'es-AR';
    var v = voiceFor('es'); if (v) u.voice = v;
    if (enTxt != null) { var o = {}; o[es] = enTxt; add(o); }
    if (opts.onend) u.onend = opts.onend;
    SS.speak(u);
  }

  /* ---------- Botón ES / EN / Los dos ---------- */
  function css() {
    var s = document.createElement('style');
    s.setAttribute('data-pfl', '');
    s.textContent =
      '.pfl2{display:block;font-size:.62em;line-height:1.15;opacity:.82;font-weight:inherit;margin-top:.1em;text-transform:none;letter-spacing:0}' +
            '#pfl-bar{position:fixed;z-index:2147483000;display:flex;gap:2px;padding:3px;border-radius:14px;background:rgba(20,16,40,.72);border:2px solid rgba(255,255,255,.35);' +
      'font:700 13px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;user-select:none;-webkit-user-select:none;box-shadow:0 3px 10px rgba(0,0,0,.25)}' +
      '#pfl-bar div{color:#fff;padding:0 8px;height:30px;line-height:30px;border-radius:10px;cursor:pointer;white-space:nowrap}' +
      '#pfl-bar div.on{background:#ffd23f;color:#2a1a00}' +
      '#pfl-bar .pk{display:none;position:absolute;top:-9px;width:12px;height:12px;border-radius:6px;border:2px solid #fff}' +
      'body.pfl-tv #pfl-bar .pk{display:block}' +
      '#pfl-toast{position:fixed;left:50%;bottom:7%;transform:translateX(-50%);z-index:2147483001;max-width:86vw;padding:12px 20px;border-radius:18px;' +
      'background:rgba(20,16,40,.9);color:#fff;font:700 clamp(18px,3.2vw,34px)/1.25 system-ui,sans-serif;text-align:center;pointer-events:none;opacity:0;transition:opacity .25s}' +
      '#pfl-toast.on{opacity:1}' +
      '@media (max-width:520px){#pfl-bar div{padding:0 6px;height:28px;line-height:28px;font-size:12px}}';
    (document.head || document.documentElement).appendChild(s);
  }
  function seg(id, label, col) {
    var d = document.createElement('div');
    d.setAttribute('role', 'button'); d.setAttribute('data-l', id); d.style.position = 'relative';
    d.textContent = label;
    if (col) { var k = document.createElement('i'); k.className = 'pk'; k.style.background = col; k.style.left = '50%'; k.style.marginLeft = '-6px'; d.appendChild(k); }
    return d;
  }
  function build() {
    if (bar || CFG.hide || !document.body) return;
    css();
    bar = document.createElement('div');
    bar.id = 'pfl-bar'; bar.setAttribute('data-pfl-skip', '');
    bar.title = 'Idioma / Language';
    bar.appendChild(seg('es', '🇦🇷 ES', '#e53935'));
    bar.appendChild(seg('en', '🇬🇧 EN', '#43a047'));
    bar.appendChild(seg('both', '🔁', '#fdd835'));
    if (!CFG.noVoice && SS) bar.appendChild(seg('other', '🔊🔄', '#1e88e5'));
    var p = CFG.top == null && CFG.bottom == null ? { top: 8 } : {};
    ['top', 'right', 'left', 'bottom'].forEach(function (k) { if (CFG[k] != null) p[k] = CFG[k]; });
    if (p.left == null && p.right == null) p.right = 62;
    for (var k in p) bar.style[k] = typeof p[k] === 'number' ? p[k] + 'px' : p[k];
    if (CFG.center) { bar.style.left = '50%'; bar.style.right = 'auto'; bar.style.transform = 'translateX(-50%)'; }
    var stop = function (e) { e.stopPropagation(); };
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'keydown'].forEach(function (ev) { bar.addEventListener(ev, stop); });
    bar.addEventListener('click', function (e) {
      e.stopPropagation(); e.preventDefault();
      var tg = e.target; while (tg && tg !== bar && !tg.getAttribute('data-l')) tg = tg.parentNode;
      if (!tg || tg === bar) return;
      var l = tg.getAttribute('data-l');
      if (l === 'other') sayOther(); else set(l);
    });
    document.body.appendChild(bar);
    toastEl = document.createElement('div'); toastEl.id = 'pfl-toast'; toastEl.setAttribute('data-pfl-skip', '');
    document.body.appendChild(toastEl);
    paint();
  }
  function paint() {
    if (!bar) return;
    var ds = bar.children;
    for (var i = 0; i < ds.length; i++) ds[i].className = ds[i].getAttribute('data-l') === lang ? 'on' : '';
  }
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg; toastEl.className = 'on';
    clearTimeout(toastT); toastT = setTimeout(function () { toastEl.className = ''; }, 2600);
  }

  /* ---------- Estado ---------- */
  function set(l, silent) {
    if (l !== 'es' && l !== 'en' && l !== 'both') return;
    var changed = l !== lang;
    lang = l;
    try { localStorage.setItem(KEY, l); } catch (e) {}
    if (document.documentElement) document.documentElement.lang = l === 'en' ? 'en' : 'es';
    if (document.body) { var b = document.body.classList; b.remove('pfl-es', 'pfl-en', 'pfl-both'); b.add('pfl-' + l); }
    cache = {};
    refresh(); paint();
    if (changed && !silent && bar) toast(l === 'es' ? '🇦🇷 Español' : l === 'en' ? '🇬🇧 English' : '🔁 Español + English');
    if (changed) for (var i = 0; i < listeners.length; i++) { try { listeners[i](l, silent); } catch (e) { if (window.console) console.error(e); } }
  }
  function on(fn) { listeners.push(fn); }
  // Agrega ?lang= (o &lang=) a una URL, para pasar el idioma al índice o a otro juego.
  function u(url) {
    if (!url) return url;
    var h = '', i = url.indexOf('#');
    if (i >= 0) { h = url.slice(i); url = url.slice(0, i); }
    url = url.replace(/([?&])lang=[^&]*&?/, '$1').replace(/[?&]$/, '');
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'lang=' + lang + h;
  }

  (function init() {
    var q = null;
    try { q = new URLSearchParams(location.search).get('lang'); } catch (e) {}
    var st = null; try { st = localStorage.getItem(KEY); } catch (e) {}
    lang = q === 'es' || q === 'en' || q === 'both' ? q : st === 'en' || st === 'both' ? st : 'es';
    if (q) { try { localStorage.setItem(KEY, lang); } catch (e) {} }
    add(window.PFL_DICT);
    try { if (/[?&](tv|hub)\b/.test(location.search) && !matchMedia('(pointer:coarse)').matches) document.documentElement.className += ' pfl-tvh'; } catch (e) {}
  })();

  window.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (k === 403 || k === 404 || k === 405 || k === 406) {
      e.preventDefault(); e.stopPropagation();
      if (document.body) document.body.classList.add('pfl-tv');
      if (k === 406) sayOther(); else set(k === 403 ? 'es' : k === 404 ? 'en' : 'both');
    }
  }, true);

  function start() {
    build();
    if (document.body) { document.body.classList.add('pfl-' + lang); if (/\bpfl-tvh\b/.test(document.documentElement.className)) document.body.classList.add('pfl-tv'); }
    document.documentElement.lang = lang === 'en' ? 'en' : 'es';
    refresh();
    observe();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.PFL = {
    get lang() { return lang; },
    set: set, on: on, t: t, en: en, main: main, add: add, u: u, say: say, sayOther: sayOther, toast: toast, refresh: refresh,
    missing: function () { return Object.keys(missing); }
  };
})();
