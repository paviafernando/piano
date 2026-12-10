(() => {
  'use strict';

  // ================== Base ==================
  const FIRST = 21;   // A0
  const LAST  = 108;  // C8
  const NAMES_ES = ['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
  const isBlack = m => [1,3,6,8,10].includes(m % 12);
  const octaveOf = m => Math.floor(m / 12) - 1;
  const $ = id => document.getElementById(id);

  // Colores por nota (arcoíris)
  const COLORS = {
    normal:   ['#ff5d73','#ff8a5b','#ffb84d','#ffd84d','#b6e35a','#5fd38d','#3cc9b0','#46b3ff','#5b8cff','#8a6bff','#c065ff','#ff5dc8'],
    princess: ['#ff8fc7','#ffa6c1','#ffc971','#ffe066','#b9f18c','#8ee6b0','#7bdff2','#90c8ff','#b4a6ff','#d29bff','#f0a6ff','#ff9ad5'],
  };

  const store = {
    get(k, d) { try { const v = localStorage.getItem('piano.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('piano.' + k, JSON.stringify(v)); } catch {} }
  };

  const state = {
    whiteW: store.get('whiteW', 0),
    scroll: 0,
    sustain: store.get('sustain', false),
    labels: store.get('labels', 1),
    volume: store.get('volume', 0.8),
    theme: store.get('theme', 'princess'),
    rotateDismissed: false,
  };
  const noteColor = m => COLORS[state.theme === 'princess' ? 'princess' : 'normal'][m % 12];
  const noteName = m => NAMES_ES[m % 12];

  // ================== Audio ==================
  let ctx = null, master = null;
  const buffers = new Map();
  let samplesReady = false;

  const SAMPLE_NAMES = ['A0'];
  for (let o = 1; o <= 7; o++) SAMPLE_NAMES.push('C'+o, 'Ds'+o, 'Fs'+o, 'A'+o);
  SAMPLE_NAMES.push('C8');
  const nameToMidi = n => {
    const m = n.match(/^([A-G])(s|#)?(-?\d)$/);
    if (!m) return null;
    const base = { C:0, D:2, E:4, F:5, G:7, A:9, B:11 }[m[1]] + (m[2] ? 1 : 0);
    return base + (parseInt(m[3]) + 1) * 12;
  };

  function initAudio() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.25;
    master = ctx.createGain();
    master.gain.value = state.volume;
    master.connect(comp).connect(ctx.destination);
    loadSamples();
  }

  async function loadSamples() {
    let done = 0;
    const setStatus = () => status(`Cargando sonido… ${Math.round(done / SAMPLE_NAMES.length * 100)}%`);
    setStatus();
    await Promise.all(SAMPLE_NAMES.map(async n => {
      try {
        const res = await fetch('samples/' + n + '.mp3');
        const arr = await res.arrayBuffer();
        const buf = await new Promise((ok, ko) => ctx.decodeAudioData(arr, ok, ko));
        buffers.set(nameToMidi(n), buf);
      } catch (e) { console.warn('No se pudo cargar', n, e); }
      done++; setStatus();
    }));
    samplesReady = buffers.size > 0;
    status(samplesReady ? 'Piano de cola listo' : 'Sonido sintetizado');
  }

  const voices = new Map();
  const held = new Set();
  const sustained = new Set();

  function nearestSample(midi) {
    let best = null, bd = 1e9;
    for (const m of buffers.keys()) { const d = Math.abs(m - midi); if (d < bd) { bd = d; best = m; } }
    return best;
  }

  function startVoice(midi, velocity = 0.85) {
    if (!ctx) return;
    stopVoice(midi, 0.04);
    const t = ctx.currentTime;
    const gain = ctx.createGain();
    gain.connect(master);
    let src;
    if (samplesReady) {
      const s = nearestSample(midi);
      src = ctx.createBufferSource();
      src.buffer = buffers.get(s);
      src.playbackRate.value = Math.pow(2, (midi - s) / 12);
      gain.gain.setValueAtTime(velocity, t);
      src.connect(gain);
      src.start(t);
    } else {
      const f = 440 * Math.pow(2, (midi - 69) / 12);
      src = ctx.createOscillator(); src.type = 'triangle'; src.frequency.value = f;
      const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
      const g2 = ctx.createGain(); g2.gain.value = 0.3;
      o2.connect(g2).connect(gain); src.connect(gain);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(velocity * 0.5, t + 0.005);
      gain.gain.exponentialRampToValueAtTime(velocity * 0.12, t + 0.6);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 4);
      src.start(t); o2.start(t); src.stop(t + 4); o2.stop(t + 4);
      src._o2 = o2;
    }
    voices.set(midi, { src, gain });
  }

  function stopVoice(midi, rel) {
    const v = voices.get(midi);
    if (!v) return;
    voices.delete(midi);
    const t = ctx.currentTime;
    const r = rel ?? (midi > 88 ? 0.25 : 0.45);
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.setTargetAtTime(0, t, r / 4);
    try { v.src.stop(t + r + 0.1); if (v.src._o2) v.src._o2.stop(t + r + 0.1); } catch {}
    setTimeout(() => v.gain.disconnect(), (r + 0.3) * 1000);
  }

  // Efectos de sonido cortos (campanita)
  function chime(freqs, step = 0.07, vol = 0.12) {
    if (!ctx || (tv.role === 'tv' && tv.sound === 'off')) return;
    const t0 = ctx.currentTime;
    freqs.forEach((f, i) => {
      const t = t0 + i * step;
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(master); o.start(t); o.stop(t + 0.55);
    });
  }
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);

  // ---- Fondo: metrónomo y base suave ----
  let noiseBuf = null;
  function bgOut() {
    if (!bgOut.g) { bgOut.g = ctx.createGain(); bgOut.g.gain.value = 0.9; bgOut.g.connect(master); }
    return bgOut.g;
  }
  function bgClick(at, accent) {
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = accent ? 1760 : 1320;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(accent ? 0.28 : 0.16, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    o.connect(g).connect(bgOut()); o.start(at); o.stop(at + 0.06);
  }
  function bgKick(at, vol = 0.32) {
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(130, at); o.frequency.exponentialRampToValueAtTime(45, at + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    o.connect(g).connect(bgOut()); o.start(at); o.stop(at + 0.24);
  }
  function bgHat(at, vol = 0.05) {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.1), ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    src.connect(f).connect(g).connect(bgOut()); src.start(at); src.stop(at + 0.06);
  }
  // Colchón suave (sintetizador cálido) para la armonía
  function bgPad(midi, at, durSec) {
    const f = hz(midi);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100;
    const g = ctx.createGain();
    const end = at + Math.max(0.2, durSec);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.055, at + 0.12);
    g.gain.setValueAtTime(0.055, end); g.gain.exponentialRampToValueAtTime(0.0001, end + 0.45);
    lp.connect(g).connect(bgOut());
    for (const det of [-7, 7]) {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.detune.value = det;
      o.connect(lp); o.start(at); o.stop(end + 0.5);
    }
    const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
    const g2 = ctx.createGain(); g2.gain.value = 0.35; o2.connect(g2).connect(lp); o2.start(at); o2.stop(end + 0.5);
  }


  function noteOn(midi) {
    initAudio();
    if (held.has(midi)) return;
    held.add(midi);
    if (rec.phase !== 'idle') recNoteOn(midi);
    sustained.delete(midi);
    startVoice(midi);
    const el = keyEls[midi];
    if (el) { el.style.setProperty('--hit', noteColor(midi)); el.classList.add('down'); }
    drawMini();
    if (game.active) gamePress(midi);
    else if (ctrl.active) padSend({ t: 'on', midi, at: now() + tv.offset });
    else if (state.theme === 'princess') { const k = keyScreen(midi); sparkle(k.x, k.top + 14, noteColor(midi), 5, 0.6); }
  }
  function noteOff(midi) {
    if (!held.has(midi)) return;
    held.delete(midi);
    if (rec.phase !== 'idle') recNoteOff(midi);
    keyEls[midi]?.classList.remove('down');
    if (state.sustain && !game.active) sustained.add(midi); else stopVoice(midi);
    drawMini();
    if (game.active) gameRelease(midi);
    else if (ctrl.active) padSend({ t: 'off', midi, at: now() + tv.offset });
  }
  function releaseSustain() {
    for (const m of sustained) if (!held.has(m)) stopVoice(m, 0.6);
    sustained.clear();
  }

  // ================== Teclado ==================
  const stage = $('stage');
  const kb = $('kb');
  const keysEl = $('keys');
  const keyEls = {};
  const whiteList = [];
  for (let m = FIRST; m <= LAST; m++) if (!isBlack(m)) whiteList.push(m);
  const WHITE_COUNT = whiteList.length;
  const whiteIndex = {};
  whiteList.forEach((m, i) => whiteIndex[m] = i);

  const BLACK_OFFSET = { 1: -0.08, 3: 0.08, 6: -0.1, 8: 0, 10: 0.1 };
  const BLACK_W = 0.6;

  const geom = { whiteW: 60, blackW: 36, totalW: 0, viewW: 0, viewH: 0, kbTop: 0 };

  function defaultWhiteW() {
    const w = stage.clientWidth || window.innerWidth;
    const target = w < 700 ? 14 : w < 1100 ? 21 : 28;
    return Math.max(28, Math.min(110, w / target));
  }

  function fitRange() { return game.active ? game : ctrl.active ? ctrl : null; }
  function labelsMode() { return fitRange() ? 2 : state.labels; }
  function noteLabel(m) {
    const lm = labelsMode();
    if (lm === 0) return '';
    const pc = m % 12;
    if (lm === 1) return pc === 0 ? 'Do' + octaveOf(m) : '';
    if (fitRange()) return NAMES_ES[pc];
    return NAMES_ES[pc] + (pc === 0 ? octaveOf(m) : '');
  }

  function buildKeys() {
    keysEl.innerHTML = '';
    for (let m = FIRST; m <= LAST; m++) {
      const el = document.createElement('div');
      el.className = isBlack(m) ? 'black' : 'white' + (m % 12 === 0 ? ' c-key' : '');
      const lbl = document.createElement('span'); lbl.className = 'lbl';
      el.appendChild(lbl);
      keyEls[m] = el;
      keysEl.appendChild(el);
    }
  }

  function blackLeft(m) {
    const wi = whiteIndex[m - 1] + 1;
    return (wi + BLACK_OFFSET[m % 12] - BLACK_W / 2) * geom.whiteW;
  }
  function keyLeft(m) { return isBlack(m) ? blackLeft(m) : whiteIndex[m] * geom.whiteW; }
  function keyWidth(m) { return isBlack(m) ? geom.blackW : geom.whiteW; }
  function viewOffset() { return geom.totalW < geom.viewW ? -(geom.viewW - geom.totalW) / 2 : state.scroll; }

  // Posición de una tecla en pantalla
  function keyScreen(m) {
    const r = kb.getBoundingClientRect();
    const left = r.left + keyLeft(m) - viewOffset();
    return { x: left + keyWidth(m) / 2, left, w: keyWidth(m), top: r.top, bottom: r.bottom };
  }

  function layout(keepCenter = true) {
    const oldCenterRatio = geom.totalW ? (state.scroll + geom.viewW / 2) / geom.totalW : null;
    geom.viewW = stage.clientWidth;
    geom.viewH = stage.clientHeight;
    // En juego: arriba caen las notas, abajo el teclado
    geom.kbTop = game.active ? Math.round(Math.min(geom.viewH * 0.58, geom.viewH - 120)) : 0;
    kb.style.top = geom.kbTop + 'px';

    if (fitRange()) {
      geom.whiteW = fitWhiteW(fitRange());
    } else {
      if (!state.whiteW) state.whiteW = defaultWhiteW();
      geom.whiteW = state.whiteW;
    }
    geom.blackW = geom.whiteW * BLACK_W;
    geom.totalW = geom.whiteW * WHITE_COUNT;
    keysEl.style.width = geom.totalW + 'px';
    const small = geom.whiteW < 40;
    for (let m = FIRST; m <= LAST; m++) {
      const el = keyEls[m];
      el.style.left = keyLeft(m) + 'px';
      el.style.width = keyWidth(m) + 'px';
      el.firstChild.textContent = noteLabel(m);
      el.style.fontSize = isBlack(m) ? (small ? '8px' : '10px') : (small ? '10px' : '12px');
    }
    if (fitRange()) {
      setScroll(fitScroll(fitRange()));
    } else if (keepCenter && oldCenterRatio !== null) {
      setScroll(oldCenterRatio * geom.totalW - geom.viewW / 2);
    } else if (!keepCenter) {
      const r = store.get('scrollRatio', null);
      setScroll(r !== null ? r * geom.totalW : whiteIndex[60] * geom.whiteW + geom.whiteW * 3.5 - geom.viewW / 2);
    } else setScroll(state.scroll);
    sizeMini();
  }

  function maxScroll() { return Math.max(0, geom.totalW - geom.viewW); }
  function setScroll(x) {
    state.scroll = Math.max(0, Math.min(maxScroll(), x));
    keysEl.style.transform = `translate3d(${-viewOffset()}px,0,0)`;
    positionMiniWin();
  }
  function saveScroll() { if (geom.totalW && !game.active) store.set('scrollRatio', state.scroll / geom.totalW); }

  function noteAt(clientX, clientY) {
    const r = kb.getBoundingClientRect();
    const x = clientX - r.left + viewOffset();
    const y = clientY - r.top;
    if (y < 0 || y > r.height) return null;
    if (x < 0 || x >= geom.totalW) return null;
    if (y < r.height * 0.62) {
      const wi = Math.floor(x / geom.whiteW);
      for (const m of [whiteList[wi] - 1, whiteList[wi] + 1]) {
        if (m >= FIRST && m <= LAST && isBlack(m)) {
          const l = blackLeft(m);
          if (x >= l && x <= l + geom.blackW) return m;
        }
      }
    }
    return whiteList[Math.min(WHITE_COUNT - 1, Math.floor(x / geom.whiteW))];
  }

  // Multitáctil + glissando
  const pointers = new Map();
  kb.addEventListener('pointerdown', e => {
    e.preventDefault();
    kb.setPointerCapture?.(e.pointerId);
    const m = noteAt(e.clientX, e.clientY);
    pointers.set(e.pointerId, m);
    if (m != null) noteOn(m);
  });
  kb.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    const m = noteAt(e.clientX, e.clientY);
    if (m === prev) return;
    pointers.set(e.pointerId, m);
    if (prev != null && ![...pointers.values()].includes(prev)) noteOff(prev);
    if (m != null) noteOn(m);
  });
  const endPointer = e => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (prev != null && ![...pointers.values()].includes(prev)) noteOff(prev);
  };
  kb.addEventListener('pointerup', endPointer);
  kb.addEventListener('pointercancel', endPointer);
  kb.addEventListener('lostpointercapture', endPointer);

  stage.addEventListener('wheel', e => {
    e.preventDefault();
    if (fitRange()) return;
    setScroll(state.scroll + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY));
    saveScroll();
  }, { passive: false });

  // ================== Minimapa ==================
  const mini = $('miniInner');
  const canvas = $('miniCanvas');
  const win = $('miniWin');
  const c2d = canvas.getContext('2d');
  let miniW = 0, miniH = 0;

  function sizeMini() {
    const dpr = window.devicePixelRatio || 1;
    miniW = mini.clientWidth; miniH = mini.clientHeight;
    if (!miniW) return;
    canvas.width = Math.round(miniW * dpr); canvas.height = Math.round(miniH * dpr);
    c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMini();
    positionMiniWin();
  }

  function drawMini() {
    if (!miniW) return;
    const ww = miniW / WHITE_COUNT;
    const princess = state.theme === 'princess';
    c2d.clearRect(0, 0, miniW, miniH);
    c2d.fillStyle = princess ? '#fff7fb' : '#fafafa';
    c2d.fillRect(0, 0, miniW, miniH);
    for (let i = 0; i < WHITE_COUNT; i++) {
      const m = whiteList[i];
      if (held.has(m)) { c2d.fillStyle = noteColor(m); c2d.fillRect(i * ww, 0, ww, miniH); }
      c2d.fillStyle = m % 12 === 0 ? (princess ? '#e07ab0' : '#888') : (princess ? '#f5c6de' : '#bbb');
      c2d.fillRect(Math.round(i * ww), 0, 1, miniH);
    }
    for (let m = FIRST; m <= LAST; m++) {
      if (!isBlack(m)) continue;
      const wi = whiteIndex[m - 1] + 1;
      const x = (wi + BLACK_OFFSET[m % 12] - BLACK_W / 2) * ww;
      c2d.fillStyle = held.has(m) ? noteColor(m) : (princess ? '#7b2cbf' : '#222');
      c2d.fillRect(x, 0, ww * BLACK_W, miniH * 0.6);
    }
  }

  function positionMiniWin() {
    if (!geom.totalW || !miniW) return;
    const ratio = miniW / geom.totalW;
    const w = Math.min(miniW, geom.viewW * ratio);
    win.style.width = w + 'px';
    win.style.left = Math.min(miniW - w, state.scroll * ratio) + 'px';
  }

  let miniDrag = null;
  mini.addEventListener('pointerdown', e => {
    e.preventDefault();
    mini.setPointerCapture?.(e.pointerId);
    const r = mini.getBoundingClientRect();
    const ratio = geom.totalW / miniW;
    const winLeft = state.scroll / ratio;
    const winW = geom.viewW / ratio;
    const x = e.clientX - r.left;
    miniDrag = { id: e.pointerId, grab: (x >= winLeft && x <= winLeft + winW) ? x - winLeft : winW / 2 };
    setScroll((x - miniDrag.grab) * ratio);
  });
  mini.addEventListener('pointermove', e => {
    if (!miniDrag || miniDrag.id !== e.pointerId) return;
    const r = mini.getBoundingClientRect();
    setScroll((e.clientX - r.left - miniDrag.grab) * (geom.totalW / miniW));
  });
  const endMini = () => { if (miniDrag) { miniDrag = null; saveScroll(); } };
  mini.addEventListener('pointerup', endMini);
  mini.addEventListener('pointercancel', endMini);

  // ================== Capa de efectos (partículas + notas que caen) ==================
  const fx = $('fx');
  const fctx = fx.getContext('2d');
  let fxW = 0, fxH = 0, fxDpr = 1;
  const particles = [];
  const texts = [];
  let rafOn = false;

  function sizeFx() {
    fxDpr = Math.min(2, window.devicePixelRatio || 1);
    fxW = window.innerWidth; fxH = window.innerHeight;
    fx.width = Math.round(fxW * fxDpr); fx.height = Math.round(fxH * fxDpr);
    fctx.setTransform(fxDpr, 0, 0, fxDpr, 0, 0);
  }

  function sparkle(x, y, color, n = 10, power = 1) {
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
      const sp = (1.5 + Math.random() * 3.5) * power;
      particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 0.08,
        life: 0, max: 40 + Math.random() * 25, size: 5 + Math.random() * 6 * Math.max(.6, power),
        color: Math.random() < 0.3 ? '#fff' : color, shape: Math.random() < 0.3 ? 'img' : state.theme === 'princess' || Math.random() < .5 ? 'star' : 'dot',
        img: PART_IMGS[Math.floor(Math.random() * 3)],
        rot: Math.random() * 6, vr: (Math.random() - .5) * 0.3,
      });
    }
    ensureLoop();
  }
  function confetti(n = 120) {
    const pal = state.theme === 'princess' ? ['#ff6fb5','#ffd166','#7bdff2','#c77dff','#fff','#b9f18c'] : COLORS.normal;
    for (let i = 0; i < n; i++) {
      particles.push({
        x: Math.random() * fxW, y: -20 - Math.random() * fxH * 0.5,
        vx: (Math.random() - .5) * 2, vy: 2 + Math.random() * 3, g: 0.03,
        life: 0, max: 200 + Math.random() * 80, size: 6 + Math.random() * 8,
        color: pal[i % pal.length], shape: Math.random() < 0.5 ? 'star' : 'rect',
        rot: Math.random() * 6, vr: (Math.random() - .5) * 0.2,
      });
    }
    ensureLoop();
  }
  function floatText(text, x, y, color, size = 22, life = 50) {
    texts.push({ text, x, y, color, size, life: 0, max: life });
    ensureLoop();
  }

  function drawStar(c, x, y, r, rot) {
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.45 : r;
      const a = rot + i * Math.PI / 5 - Math.PI / 2;
      c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath(); c.fill();
  }
  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  const PART_IMGS = ['star', 'sparkles', 'glowstar'].map(n => { const i = new Image(); i.src = 'img/' + n + '.webp'; return i; });
  let flashA = 0;
  function flash(a = 0.32) { flashA = a; ensureLoop(); }
  function ensureLoop() { if (!rafOn) { rafOn = true; requestAnimationFrame(loop); } }

  function loop() {
    fctx.clearRect(0, 0, fxW, fxH);
    if (game.active && !game.ended) { gameTick(); drawLane(); }
    if (ctrl.active && ctrl.holds.size) drawPadHolds();

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life++; p.x += p.vx; p.y += p.vy; p.vy += p.g; p.rot += p.vr;
      if (p.life > p.max || p.y > fxH + 40) { particles.splice(i, 1); continue; }
      const a = 1 - p.life / p.max;
      fctx.globalAlpha = Math.max(0, Math.min(1, a * 1.4));
      fctx.fillStyle = p.color;
      if (p.shape === 'img' && p.img.complete && p.img.naturalWidth) { fctx.save(); fctx.translate(p.x, p.y); fctx.rotate(p.rot); const z = p.size * 2.4; fctx.drawImage(p.img, -z / 2, -z / 2, z, z); fctx.restore(); }
      else if (p.shape === 'star' || p.shape === 'img') drawStar(fctx, p.x, p.y, p.size, p.rot);
      else if (p.shape === 'rect') { fctx.save(); fctx.translate(p.x, p.y); fctx.rotate(p.rot); fctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2); fctx.restore(); }
      else { fctx.beginPath(); fctx.arc(p.x, p.y, p.size / 2, 0, 7); fctx.fill(); }
    }
    fctx.globalAlpha = 1;

    for (let i = texts.length - 1; i >= 0; i--) {
      const t = texts[i];
      t.life++;
      if (t.life > t.max) { texts.splice(i, 1); continue; }
      const k = t.life / t.max;
      const scale = k < 0.15 ? 0.6 + k / 0.15 * 0.5 : 1.1 - Math.min(0.1, (k - 0.15));
      fctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      fctx.font = `800 ${Math.round(t.size * scale)}px ${getComputedStyle(document.body).fontFamily}`;
      fctx.textAlign = 'center'; fctx.textBaseline = 'middle';
      fctx.lineWidth = 5; fctx.strokeStyle = 'rgba(0,0,0,.35)';
      fctx.strokeText(t.text, t.x, t.y - k * 30);
      fctx.fillStyle = t.color;
      fctx.fillText(t.text, t.x, t.y - k * 30);
    }
    fctx.globalAlpha = 1;

    if (flashA > 0.01) {
      fctx.fillStyle = state.theme === 'princess' ? `rgba(255,220,240,${flashA})` : `rgba(255,236,190,${flashA})`;
      fctx.fillRect(0, 0, fxW, fxH); flashA *= 0.86;
    }
    if ((game.active && !game.ended) || (ctrl.active && ctrl.holds.size) || particles.length || texts.length || flashA > 0.01) requestAnimationFrame(loop);
    else { rafOn = false; fctx.clearRect(0, 0, fxW, fxH); }
  }

  // ================== Juego ==================
  function parseVoice(str, voice) {
    let t = 0; const notes = [], rests = [];
    for (const tok of (str || '').trim().split(/\s+/)) {
      if (!tok) continue;
      const [nm, d] = tok.split(':');
      const dur = d ? parseFloat(d) : 1;
      if (nm === 'R') rests.push({ beat: t, beats: dur, voice });
      else for (const part of nm.split('+')) notes.push({ midi: nameToMidi(part), beat: t, beats: dur, voice });
      t += dur;
    }
    return { notes, rests, length: t };
  }
  function prepSong(s) {
    const mel = parseVoice(s.notes, 0);
    const bass = s.bass ? parseVoice(s.bass, 1) : { notes: [] };
    return { ...s, parsed: mel.notes, rests: mel.rests, bassParsed: bass.notes, length: mel.length };
  }
  const SONGS = (window.SONGS || []).map(prepSong);
  for (const s of store.get('mySongs', [])) { try { SONGS.push(prepSong(s)); } catch {} }

  // ---- Figuras musicales ----
  const FIG = [
    [4, 'Redonda', '4 tiempos'], [3, 'Blanca con puntillo', '3 tiempos'], [2, 'Blanca', '2 tiempos'],
    [1.5, 'Negra con puntillo', '1 tiempo y medio'], [1, 'Negra', '1 tiempo'],
    [0.75, 'Corchea con puntillo', '¾ de tiempo'], [0.5, 'Corchea', '½ tiempo'], [0.25, 'Semicorchea', '¼ de tiempo'],
  ];
  function figureOf(beats) {
    const f = FIG.find(f => Math.abs(f[0] - beats) < 1e-6);
    return f ? { name: f[1], time: f[2] } : { name: beats + ' tiempos', time: beats + ' tiempos' };
  }
  function figBase(beats) {
    const dotted = [0.75, 1.5, 3].some(v => Math.abs(v - beats) < 1e-6);
    return { base: dotted ? beats / 1.5 : beats, dotted };
  }
  // Dibujito de la figura (SVG) para el cartel
  function figureSVG(beats, color) {
    const { base, dotted } = figBase(beats);
    const hollow = base >= 2;
    let s = `<svg viewBox="0 0 24 30" width="20" height="25"><ellipse cx="9" cy="23" rx="5.6" ry="4" transform="rotate(-22 9 23)" fill="${hollow ? 'none' : color}" stroke="${color}" stroke-width="${hollow ? 2 : 1}"/>`;
    if (base < 4) s += `<line x1="14" y1="22" x2="14" y2="3" stroke="${color}" stroke-width="1.8"/>`;
    if (base <= 0.5) s += `<path d="M14 3 q7 5 4 12" fill="none" stroke="${color}" stroke-width="2"/>`;
    if (base <= 0.25) s += `<path d="M14 8 q7 5 4 12" fill="none" stroke="${color}" stroke-width="2"/>`;
    if (dotted) s += `<circle cx="20" cy="23" r="1.9" fill="${color}"/>`;
    return s + '</svg>';
  }

  const WIN = { perfect: 75, great: 150, good: 240 };
  const LEAD = 2600;
  const tempoVal = () => parseFloat($('tempo').value) || 1;

  const game = {
    active: false, mode: 'learn', song: null, notes: [], mine: [], groups: [], gidx: 0, tempo: 1, msBeat: 600,
    start: 0, hold: null, paused: false, waiting: false, idx: 0, ended: false, holding: new Set(),
    score: 0, combo: 0, maxCombo: 0, counts: null, mistakes: 0, look: 2400, duo: false, grand: false,
    lo: 60, hi: 72, targetKey: '', targets: [], endAt: 0, figI: -1, rests: [],
  };
  function fitWhiteW(r) {
    const wl = whiteIndex[r.lo - (isBlack(r.lo) ? 1 : 0)];
    const wh = whiteIndex[r.hi + (isBlack(r.hi) ? 1 : 0)];
    return Math.max(28, Math.min(ctrl.active ? 160 : 120, geom.viewW / (wh - wl + 1 + (ctrl.active ? 1 : 2))));
  }
  function fitScroll(r) {
    const wl = whiteIndex[r.lo - (isBlack(r.lo) ? 1 : 0)];
    const wh = whiteIndex[r.hi + (isBlack(r.hi) ? 1 : 0)];
    return (wl + wh + 1) / 2 * geom.whiteW - geom.viewW / 2;
  }
  const now = () => performance.now();
  function gameTime() { return game.hold !== null ? game.hold : now() - game.start; }

  // Corcheas y semicorcheas seguidas dentro del mismo tiempo se unen con barra
  function computeBeams(notes, cfg) {
    const unit = cfg?.unit || 1, off = cfg?.offset || 0;
    const cell = b => Math.floor((b - off) / unit + 1e-6);
    for (const v of [0, 1]) {
      const list = notes.filter(n => n.voice === v);
      const chordBeat = new Set();
      list.forEach((n, i) => { if (list.some((o, j) => j !== i && Math.abs(o.beat - n.beat) < 1e-6)) chordBeat.add(n); });
      let grp = [];
      const close = () => { if (grp.length >= 2) { const g = grp.slice(); g.forEach(n => n.beam = g); } grp = []; };
      for (const n of list) {
        const flagged = figBase(n.beats).base <= 0.5 && !chordBeat.has(n);
        const prev = grp[grp.length - 1];
        if (flagged && prev && Math.abs(prev.beat + prev.beats - n.beat) < 1e-6 && cell(prev.beat) === cell(n.beat)) grp.push(n);
        else { close(); if (flagged) grp.push(n); }
      }
      close();
    }
  }

  function startGame(song, mode, opts = {}) {
    stopPreview();
    initAudio();
    if (tv.role === 'pad' && tv.connected) {
      padSend({ t: 'start', song: song.id, mode, tempo: tempoVal(), view: store.get('view', 'blocks'), bg: store.get('bg', 'off') });
      hideAll();
      toast('📺 ¡A jugar en la tele!', 1500);
      return;
    }
    if (tv.role === 'tv') { tvBegin(song, mode, tempoVal(), store.get('view', 'blocks'), store.get('bg', 'off')); return; }
    const duoOn = mode !== 'guess' && duo.connected;
    if (duoOn && !opts.remote) {
      duoSend({ t: 'start', song: song.id, mode, tempo: tempoVal(), bg: store.get('bg', 'off') });
      hideAll();
      setTimeout(() => beginGame(song, mode, { duo: true, bg: store.get('bg', 'off') }), Math.min(250, duo.rtt / 2));
      return;
    }
    beginGame(song, mode, { duo: duoOn, tempo: opts.tempo });
  }

  function beginGame(song, mode, o) {
    game.active = false;
    for (const m of [...held]) noteOff(m);
    releaseSustain();
    hideAll();
    setTargets([]);
    game.active = true; game.ended = false; game.paused = false; game.waiting = false;
    game.song = song; game.mode = mode; game.duo = !!o.duo;
    game.tempo = o.tempo ?? tempoVal();
    game.view = mode === 'guess' ? 'staff' : mode === 'learn' ? (o.view || store.get('view', 'blocks')) : 'blocks';
    game.holding = new Set(); game.endAt = 0; game.figI = -1; game.rests = []; game.clusters = [];
    game.score = 0; game.combo = 0; game.maxCombo = 0; game.mistakes = 0; game.idx = 0; game.gidx = 0;
    game.counts = { perfect: 0, great: 0, good: 0, miss: 0, short: 0, long: 0 };
    game.partnerResult = null; game.myResult = null;
    game.tv = !!o.tv; game.padScore = {}; game.padTgt = {};
    game.bg = mode === 'guess' ? 'off' : (o.bg || store.get('bg', 'off'));
    game.bgBeat = null; game.autoIdx = 0; game.auto = []; game.bgCount = 0; game.bgPads = 0;
    if (mode === 'guess') {
      game.tempo = 1; game.grand = false;
      const pool = GUESS_POOLS[song.level];
      game.notes = [];
      for (let i = 0; i < GUESS_LEN; i++) {
        let m;
        do { m = pool[Math.floor(Math.random() * pool.length)]; } while (i && m === game.notes[i - 1].midi);
        game.notes.push({ i, voice: 0, midi: m, ms: 0, dur: 0, beats: 1, state: 'pending', mist: 0, mine: true });
      }
      game.mine = game.notes; game.groups = [];
      game.qStart = 0; game.lockUntil = 0; game.answerTimes = [];
    } else {
      const useBass = game.tv ? (tv.pads.length >= 2 || song.level === 3) : (game.duo || song.level === 3);
      const myVoices = game.tv ? (useBass ? [0, 1] : [0]) : game.duo ? [duo.hand === 'right' ? 0 : 1] : useBass ? [0, 1] : [0];
      const ownerOf = v => {
        if (!game.tv) return undefined;
        if (tv.pads.length >= 2) return (tv.pads.find(p => p.hand === (v === 0 ? 'right' : 'left')) || tv.pads[0]).id;
        return tv.pads[0]?.id;
      };
      game.grand = useBass;
      game.msBeat = 60000 / (song.bpm * game.tempo);
      const src = song.parsed.concat(useBass ? song.bassParsed : []).sort((a, b) => a.beat - b.beat || a.voice - b.voice);
      game.notes = src.map((n, i) => ({
        i, voice: n.voice, midi: n.midi, beat: n.beat, beats: n.beats,
        ms: LEAD + n.beat * game.msBeat, dur: n.beats * game.msBeat,
        state: 'pending', mist: false, pressed: false, mine: myVoices.includes(n.voice), owner: ownerOf(n.voice),
      }));
      game.mine = game.notes.filter(n => n.mine);
      // La base toca la mano izquierda cuando nadie la está tocando
      if (!useBass) game.auto = song.bassParsed.map(n => ({ midi: n.midi, ms: LEAD + n.beat * game.msBeat, dur: n.beats * game.msBeat }));
      game.meter = song.meter || 4; game.pickup = song.pickup || 0;
      game.rests = song.rests.map(r => ({ ...r, ms: LEAD + r.beat * game.msBeat }));
      game.groups = [];
      for (const n of game.notes) {
        const g = game.groups[game.groups.length - 1];
        if (g && Math.abs(g.ms - n.ms) < 1) g.notes.push(n);
        else game.groups.push({ ms: n.ms, notes: [n] });
      }
      computeBeams(game.notes, song.beam);
      // Notas simultáneas de la misma mano = un acorde en el pentagrama
      game.clusters = [];
      const cmap = new Map();
      for (const n of game.notes) {
        const key = n.voice + '|' + Math.round(n.ms);
        let cl = cmap.get(key);
        if (!cl) { cl = { voice: n.voice, ms: n.ms, beats: n.beats, notes: [] }; cmap.set(key, cl); game.clusters.push(cl); }
        cl.notes.push(n);
      }
    }
    const mids = mode === 'guess' ? GUESS_POOLS[song.level] : game.mine.map(n => n.midi);
    game.lo = Math.min(...mids); game.hi = Math.max(...mids);
    game.look = mode === 'learn' ? 2600 : Math.max(1500, Math.min(2600, 2200 / Math.sqrt(game.tempo)));
    game.start = now(); game.hold = null;
    document.body.classList.add('ingame');
    $('bar').hidden = true; $('mini').hidden = true; $('hud').hidden = false;
    $('hudEmoji').textContent = song.emoji;
    $('hudName').textContent = song.name + (game.duo ? (duo.hand === 'right' ? ' · 👉' : ' · 👈') : '');
    $('hudFig').innerHTML = '';
    updateHud();
    requestAnimationFrame(() => { layout(false); ensureLoop(); });
  }

  function endGameUI() {
    game.active = false;
    setTargets([]);
    document.body.classList.remove('ingame');
    $('bar').hidden = false; $('mini').hidden = false; $('hud').hidden = true;
    for (const m of [...held]) noteOff(m);
    requestAnimationFrame(() => layout(false));
  }

  function setTargets(list, wrong = false) {
    const key = list.join(',');
    if (key === game.targetKey && !wrong) return;
    for (const m of game.targets) if (!list.includes(m)) keyEls[m]?.classList.remove('target', 'wrong');
    for (const m of list) {
      const el = keyEls[m];
      el.style.setProperty('--tgt', noteColor(m));
      el.classList.add('target');
      if (wrong) { el.classList.remove('wrong'); void el.offsetWidth; el.classList.add('wrong'); }
    }
    game.targets = list.slice(); game.targetKey = key;
  }

  function mult() { return 1 + Math.min(3, Math.floor(game.combo / 10)); }

  function updateHud(bumpScore) {
    $('hudScore').textContent = '⭐ ' + game.score.toLocaleString('es-AR');
    const c = game.combo;
    $('hudCombo').textContent = c >= 2 ? `🔥 ${c}${mult() > 1 ? ' ×' + mult() : ''}` : '';
    const done = game.mode === 'guess' ? game.idx
      : game.mode === 'learn' ? game.mine.filter(n => n.pressed).length
      : game.mine.filter(n => n.state !== 'pending').length;
    $('hudProg').style.width = (done / Math.max(1, game.mode === 'guess' ? game.notes.length : game.mine.length) * 100) + '%';
    if (bumpScore) { const s = $('hudScore'); s.classList.remove('bump'); void s.offsetWidth; s.classList.add('bump'); }
    if (game.tv) tvBroadcast({ t: 'score', score: game.score, combo: game.combo, mult: mult(), prog: $('hudProg').style.width });
  }

  // Cartel con la figura de la nota que se está tocando
  function updateFig(n) {
    const el = $('hudFig');
    if (!n) { if (game.figI !== -1) { el.innerHTML = ''; game.figI = -1; } return; }
    if (game.figI === n.i) return;
    game.figI = n.i;
    const f = figureOf(n.beats);
    const ink = state.theme === 'princess' ? '#7b2cbf' : '#eee';
    el.innerHTML = `${figureSVG(n.beats, ink)}<span><b>${f.name}</b><small>${f.time}</small></span>`;
  }

  const JUDGE_TXT = {
    perfect: { normal: '¡Perfecto!', princess: '¡Perfecto! ✨' },
    great:   { normal: '¡Genial!',   princess: '¡Genial! 💖' },
    good:    { normal: '¡Bien!',     princess: '¡Bien! 🌸' },
  };

  function onHit(n, kind, pts) {
    if (game.tv) { game.padScore[n.owner] = (game.padScore[n.owner] || 0) + pts * mult(); tvFx(n.owner, { t: 'fx', k: kind, midi: n.midi }); }
    game.combo++;
    game.maxCombo = Math.max(game.maxCombo, game.combo);
    game.score += pts * mult();
    const k = keyScreen(n.midi);
    const hitY = k.top;
    const power = kind === 'perfect' ? 1.3 : kind === 'great' ? 1 : 0.7;
    sparkle(k.x, hitY, noteColor(n.midi), kind === 'perfect' ? 16 : 10, power);
    const theme = state.theme === 'princess' ? 'princess' : 'normal';
    floatText(JUDGE_TXT[kind][theme], k.x, hitY - 40, kind === 'perfect' ? '#ffe066' : kind === 'great' ? '#9cf6ff' : '#ffffff', 22);
    if (game.combo > 0 && game.combo % 10 === 0) {
      floatText(`¡Combo ×${game.combo}! ${state.theme === 'princess' ? '🦄' : '🔥'}`, fxW / 2, k.top / 2 + 30, '#ff9ad5', 34, 70);
      play('combo', 0.45); if (game.combo % 20 === 0) play('sparklebig', 0.4);
      flash();
    }
    updateHud(true);
  }
  function onMiss(n, wrong) {
    if (game.tv) tvFx(n.owner, { t: 'fx', k: wrong ? 'wrong' : 'miss', midi: n.midi });
    game.combo = 0;
    const k = keyScreen(n.midi);
    floatText(wrong ? '¡Ups! Probá otra 💫' : 'Ups', k.x, k.top - 30, '#ffb3c6', wrong ? 20 : 18);
    if (wrong && !game.tv) play('fail', 0.3);
    updateHud();
  }

  // ---- Aprender: duración de cada nota ----
  const holdTol = dur => ({ perfect: Math.max(dur * 0.2, 110), good: Math.max(dur * 0.38, 180) });

  function judgeHold(n, heldMs) {
    game.holding.delete(n);
    if (game.tv) tvFx(n.owner, { t: 'holdEnd', midi: n.midi });
    const tol = holdTol(n.dur);
    const err = heldMs - n.dur;
    const k = keyScreen(n.midi);
    if (Math.abs(err) <= tol.good) {
      const kind = Math.abs(err) <= tol.perfect ? 'perfect' : 'good';
      game.counts[kind]++;
      onHit(n, kind, kind === 'perfect' ? 100 : 60);
      if (n.mist) { game.combo = 0; updateHud(); }
    } else {
      n.durBad = true;
      const short = err < 0;
      if (game.tv) tvFx(n.owner, { t: 'fx', k: short ? 'short' : 'long', midi: n.midi });
      game.counts[short ? 'short' : 'long']++;
      game.combo = 0;
      floatText(short ? '⚡ ¡Más largo!' : '⏳ ¡Más corto!', k.x, k.top - 40, '#ffd6a5', 22);
      updateHud();
    }
  }

  function gameRelease(m, who, at) {
    if (game.mode !== 'learn') return;
    for (const n of game.holding) if (n.midi === m && (who === undefined || n.owner === who)) { judgeHold(n, (at ?? now()) - n.pressReal); break; }
  }

  // Avanza cuando todas las notas del grupo (acorde) están tocadas, propias o del compañero
  function checkGroup() {
    let advanced = false;
    let g;
    while ((g = game.groups[game.gidx]) && g.notes.every(n => n.pressed)) {
      g.notes.forEach(n => { if (n.state === 'pending') n.state = 'hit'; });
      game.gidx++; advanced = true;
      game.start = now() - g.ms; game.hold = null; game.waiting = false;
    }
    if (advanced) setTargets([]);
  }

  function gamePress(m, who, at) {
    if (!game.active || game.paused || game.ended) return;
    if (game.mode === 'guess') return guessPress(m, who);
    const own = x => who === undefined || x.owner === who;
    const t = (at !== undefined && game.hold === null) ? at - game.start : gameTime();
    if (game.mode === 'learn') {
      const g = game.groups[game.gidx];
      if (!g) return;
      const early = g.ms - t;
      if (!(game.waiting || early < 700)) return;
      const n = g.notes.find(x => x.mine && own(x) && !x.pressed && x.midi === m);
      if (n) {
        n.pressed = true;
        n.pressReal = at ?? now();
        if (game.tv) tvFx(n.owner, { t: 'hold', midi: n.midi, dur: n.dur, beats: n.beats });
        game.holding.add(n);
        game.score += n.mist ? 20 : 50;
        if (game.tv) game.padScore[n.owner] = (game.padScore[n.owner] || 0) + (n.mist ? 20 : 50);
        const k = keyScreen(n.midi);
        sparkle(k.x, k.top, noteColor(n.midi), 8, 0.8);
        if (game.duo) duoSend({ t: 'press', i: n.i });
        checkGroup();
        updateHud(true);
      } else if (!g.notes.some(x => x.mine && own(x) && x.midi === m)) {
        const pend = g.notes.filter(x => x.mine && own(x) && !x.pressed);
        if (!pend.length) return;
        if (!g.mistCounted) { g.mistCounted = true; game.mistakes++; }
        pend.forEach(x => x.mist = true);
        onMiss(pend[0], true);
        setTargets(pend.map(x => x.midi), true);
      }
      return;
    }
    // Desafío: la nota propia pendiente más cercana de esa tecla
    let best = null, bd = 1e9;
    for (const n of game.mine) {
      if (n.state !== 'pending' || n.midi !== m || !own(n)) continue;
      const d = Math.abs(t - n.ms);
      if (d < bd) { bd = d; best = n; }
      if (n.ms - t > WIN.good) break;
    }
    if (!best || bd > WIN.good) return;
    const kind = bd <= WIN.perfect ? 'perfect' : bd <= WIN.great ? 'great' : 'good';
    best.state = 'hit';
    game.counts[kind]++;
    onHit(best, kind, kind === 'perfect' ? 300 : kind === 'great' ? 200 : 100);
  }

  // ---- Adivinar notas ----
  const GUESS_LEN = 15;
  const range = (a, b, whitesOnly) => { const r = []; for (let m = a; m <= b; m++) if (!whitesOnly || !isBlack(m)) r.push(m); return r; };
  const GUESS_POOLS = { 1: range(60, 72, true), 2: range(57, 79, true), 3: range(55, 84, false) };
  const GUESS_LEVELS = [
    { id: 'guess1', name: 'Adivinar: Do a Do', emoji: '🔮', level: 1, desc: 'Notas blancas del Do central al Do de arriba' },
    { id: 'guess2', name: 'Adivinar: más notas', emoji: '🔮', level: 2, desc: 'Blancas de La3 a Sol5, con líneas adicionales' },
    { id: 'guess3', name: 'Adivinar: con sostenidos', emoji: '🔮', level: 3, desc: 'De Sol3 a Do6, también teclas negras (♯)' },
  ];

  function guessPress(m, who) {
    const n = game.notes[game.idx];
    if (!n || now() < game.lockUntil || !game.qStart) return;
    n.owner = who;
    const k = keyScreen(n.midi);
    if (m === n.midi) {
      const el = now() - game.qStart;
      game.answerTimes.push(el);
      const speed = Math.max(0, Math.round(100 - Math.max(0, el - 1200) / 40));
      game.counts[n.mist ? 'good' : 'perfect']++;
      n.state = 'hit';
      onHit(n, n.mist ? 'good' : (el < 2500 ? 'perfect' : 'great'), (n.mist ? 40 : 100) + (n.mist ? 0 : speed));
      if (n.mist) { game.combo = 0; updateHud(); }
      floatText(noteName(n.midi), k.x, k.top - 80, '#fff', 30, 45);
      game.idx++;
      game.lockUntil = now() + 450;
      game.qStart = 0;
      setTargets([]);
      if (game.tv) tvBroadcast({ t: 'tgt', list: [] });
      if (game.idx >= game.notes.length) game.endAt = now() + 700;
    } else {
      n.mist++;
      if (n.mist === 1) game.mistakes++;
      game.combo = 0;
      const wk = keyScreen(m);
      const sameName = m % 12 === n.midi % 12;
      floatText(sameName ? `¡Es ${noteName(m)}! Pero ${m < n.midi ? 'más aguda ⬆' : 'más grave ⬇'}` : '¡Ups! Probá otra 💫', wk.x, wk.top - 30, '#ffb3c6', 19);
      if (game.tv) tvFx(who, { t: 'fx', k: 'wrong', midi: m, txt: sameName ? `¡Es ${noteName(m)}! Pero ${m < n.midi ? 'más aguda ⬆' : 'más grave ⬇'}` : null });
      if (n.mist >= 2) { setTargets([n.midi], true); if (game.tv) tvFx(who, { t: 'tgt', list: [n.midi], wrong: true }); }
      updateHud();
    }
  }

  // ¿Este dispositivo es el que hace sonar el fondo?
  function bgHere() {
    if (!ctx || game.bg === 'off' || game.mode === 'guess') return false;
    if (tv.role === 'tv') return tv.sound !== 'off';
    if (game.duo) return duo.hand === 'right';
    return true;
  }
  function bgTick(t) {
    if (!bgHere()) return;
    const ahead = game.mode === 'learn' ? 25 : 90;
    const atOf = ms => ctx.currentTime + Math.max(0, (ms - t) / 1000);
    if (game.bgBeat === null) game.bgBeat = Math.ceil((t - LEAD) / game.msBeat - 1e-6);
    // Tiempos (incluye la cuenta antes de empezar)
    for (;;) {
      const b = game.bgBeat, ms = LEAD + b * game.msBeat;
      if (ms > t + ahead) break;
      game.bgBeat++;
      game.bgCount = (game.bgCount || 0) + 1;
      if (ms < t - 40) continue;
      const inBar = (((b - game.pickup) % game.meter) + game.meter) % game.meter;
      const accent = inBar === 0;
      const counting = ms < LEAD;
      if (game.bg === 'metro' || counting) bgClick(atOf(ms), accent);
      else {
        if (accent) bgKick(atOf(ms));
        else if (game.meter === 4 && inBar === 2) bgKick(atOf(ms), 0.18);
        bgHat(atOf(ms), accent ? 0.06 : 0.045);
        if (game.mode !== 'learn') bgHat(atOf(ms + game.msBeat / 2), 0.025);
      }
    }
    // Armonía de la mano izquierda (si nadie la toca)
    if (game.bg === 'base') {
      while (game.autoIdx < game.auto.length && game.auto[game.autoIdx].ms <= t + ahead) {
        const a = game.auto[game.autoIdx++];
        game.bgPads = (game.bgPads || 0) + 1;
        if (a.ms < t - 40) continue;
        bgPad(a.midi, atOf(a.ms), a.dur / 1000 * 0.95);
      }
    }
  }

  function gameTick() {
    if (game.paused || game.ended) return;
    const t = gameTime();
    if (game.mode !== 'guess') bgTick(t);

    if (game.mode === 'guess') {
      if (!game.qStart && game.idx < game.notes.length && now() >= game.lockUntil && t > 900) game.qStart = now();
    } else if (game.mode === 'learn') {
      for (const h of [...game.holding]) if (now() - h.pressReal > h.dur + holdTol(h.dur).good) judgeHold(h, now() - h.pressReal);
      const g = game.groups[game.gidx];
      let figNote = null;
      for (const h of game.holding) if (!figNote || h.voice < figNote.voice || h.pressReal > figNote.pressReal) figNote = h;
      if (g) {
        if (!game.waiting && t >= g.ms) { game.waiting = true; game.hold = g.ms; }
        const pend = g.notes.filter(n => n.mine && !n.pressed);
        setTargets(g.ms - t < 1500 ? pend.map(n => n.midi) : []);
        if (game.tv) tvTargets(g.ms - t < 1500 ? pend : []);
        if (!figNote) figNote = pend[0] || null;
      } else if (!game.endAt && !game.holding.size) game.endAt = now() + 700;
      updateFig(figNote);
    } else {
      const targets = [];
      let figNote = null;
      for (const n of game.mine) {
        if (n.state !== 'pending') continue;
        if (t - n.ms > WIN.good) { n.state = 'miss'; game.counts.miss++; onMiss(n); continue; }
        const d = n.ms - t;
        if (!figNote) figNote = n;
        if (d < 350 && (!targets.length || Math.abs(game.mine[targets[0]].ms - n.ms) < 1)) targets.push(game.mine.indexOf(n));
        if (d > 400) break;
      }
      setTargets(targets.map(i => game.mine[i].midi));
      if (game.tv) tvTargets(targets.map(i => game.mine[i]));
      updateFig(figNote);
      const last = game.mine[game.mine.length - 1];
      if (!game.endAt && game.mine.every(n => n.state !== 'pending')) game.endAt = now() + Math.max(600, last.dur);
    }
    if (game.endAt && now() >= game.endAt) finishGame();
  }

  // ---- Pentagrama ----
  // Posición: letra (Do=0 … Si=6) + octava*7; y si lleva sostenido
  const PC_STEP = [[0,0],[0,1],[1,0],[1,1],[2,0],[3,0],[3,1],[4,0],[4,1],[5,0],[5,1],[6,0]];
  const staffStep = m => PC_STEP[m % 12][0] + octaveOf(m) * 7;
  const hasSharp = m => PC_STEP[m % 12][1] === 1;
  // Clave de Sol: líneas Mi4..Fa5 (pasos 30..38). Clave de Fa: Sol2..La3 (pasos 18..26).
  const TREBLE = { mid: 34, low: 28, high: 40, clef: '𝄞' };
  const BASS = { mid: 22, low: 16, high: 28, clef: '𝄢' };

  function noteGeom(x, m, g, st) {
    const step = staffStep(m);
    return { step, y: st.y(step), rx: g * 0.68, ry: g * 0.5 };
  }

  // Dibuja una nota o un acorde (varias notas con una sola plica)
  function drawChord(c, x, midis, beats, g, st, ink, opts = {}) {
    const rx = g * 0.68, ry = g * 0.5;
    const items = midis.map(m => ({ m, step: staffStep(m) })).sort((a, b) => a.step - b.step);
    const lo = items[0].step, hi = items[items.length - 1].step;
    const up = (lo + hi) / 2 < st.mid;
    // Segundas: la nota de al lado va del otro lado de la plica
    const seq = up ? items : items.slice().reverse();
    let prev = null;
    for (const it of seq) {
      it.dx = (prev && Math.abs(it.step - prev.step) === 1 && prev.dx === 0) ? (up ? rx * 1.84 : -rx * 1.84) : 0;
      prev = it;
    }
    const minDx = Math.min(0, ...items.map(i => i.dx)), maxDx = Math.max(0, ...items.map(i => i.dx));
    c.strokeStyle = ink; c.lineWidth = Math.max(1.2, g * 0.11);
    const ledger = s => { c.beginPath(); c.moveTo(x + minDx - rx * 1.65, st.y(s)); c.lineTo(x + maxDx + rx * 1.65, st.y(s)); c.stroke(); };
    for (let s = st.low; s >= lo; s -= 2) ledger(s);
    for (let s = st.high; s <= hi; s += 2) ledger(s);
    const { base, dotted } = figBase(beats);
    const hollow = base >= 2;
    for (const it of items) {
      const hx = x + it.dx, y = st.y(it.step);
      if (opts.halo && (!opts.haloSet || opts.haloSet.has(it.m))) {
        const a = c.globalAlpha;
        c.fillStyle = typeof opts.halo === 'function' ? opts.halo(it.m) : opts.halo; c.globalAlpha = a * 0.4;
        c.beginPath(); c.arc(hx, y, g * 1.5, 0, 7); c.fill();
        c.globalAlpha = a;
      }
      c.save(); c.translate(hx, y); c.rotate(-0.38);
      c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, 7); c.fillStyle = ink; c.fill();
      if (hollow) {
        c.beginPath(); c.ellipse(0, 0, rx * (base >= 4 ? 0.45 : 0.72), ry * (base >= 4 ? 0.62 : 0.42), base >= 4 ? 0.9 : 0, 0, 7);
        c.fillStyle = st.paper; c.fill();
      }
      c.restore();
      if (dotted) {
        c.fillStyle = ink;
        c.beginPath(); c.arc(x + maxDx + rx + g * 0.45, it.step % 2 === 0 ? y - g * 0.5 : y, g * 0.17, 0, 7); c.fill();
      }
    }
    // Sostenidos (escalonados si están cerca)
    let acc = 0, lastAccStep = -99;
    for (const it of items.slice().reverse()) {
      if (!hasSharp(it.m)) continue;
      acc = lastAccStep - it.step < 6 ? acc + 1 : 0; lastAccStep = it.step;
      const y = st.y(it.step);
      const ax = x + minDx - rx - g * 0.95 - acc * g * 1.1, w = g * 0.42;
      c.strokeStyle = ink; c.lineWidth = Math.max(1, g * 0.1);
      c.beginPath();
      c.moveTo(ax - w * 0.45, y - g * 1.25); c.lineTo(ax - w * 0.45, y + g * 1.35);
      c.moveTo(ax + w * 0.45, y - g * 1.35); c.lineTo(ax + w * 0.45, y + g * 1.25);
      c.stroke();
      c.lineWidth = Math.max(1.6, g * 0.24);
      c.beginPath();
      c.moveTo(ax - w, y - g * 0.3); c.lineTo(ax + w, y - g * 0.55);
      c.moveTo(ax - w, y + g * 0.55); c.lineTo(ax + w, y + g * 0.3);
      c.stroke();
    }
    // Plica y corchetes
    const sx = up ? x + rx * 0.92 : x - rx * 0.92;
    const yNear = up ? st.y(lo) : st.y(hi), yFar = up ? st.y(hi) : st.y(lo);
    if (base < 4 && !opts.noStem) {
      const ey = up ? yFar - g * 3.4 : yFar + g * 3.4;
      c.strokeStyle = ink; c.lineWidth = Math.max(1.2, g * 0.12);
      c.beginPath(); c.moveTo(sx, yNear); c.lineTo(sx, ey); c.stroke();
      const flags = base <= 0.25 ? 2 : base <= 0.5 ? 1 : 0;
      c.fillStyle = ink;
      for (let f = 0; f < flags; f++) {
        const d = up ? 1 : -1;
        const fy = ey + d * f * g * 0.85;
        c.beginPath();
        c.moveTo(sx, fy);
        c.bezierCurveTo(sx + g * 0.3, fy + d * g * 0.9, sx + g * 1.5, fy + d * g * 1.2, sx + g * 1.0, fy + d * g * 2.6);
        c.bezierCurveTo(sx + g * 1.2, fy + d * g * 1.5, sx + g * 0.4, fy + d * g * 1.25, sx, fy + d * g * 1.1);
        c.closePath(); c.fill();
      }
    }
    return { x, y: st.y(items[0].step), up, sx, step: items[0].step };
  }
  const drawNote = (c, x, m, beats, g, st, ink, opts) => drawChord(c, x, [m], beats, g, st, ink, opts);

  // Barra que une corcheas/semicorcheas
  function drawBeam(c, items, g, st, ink) {
    const avg = items.reduce((a, it) => a + it.step, 0) / items.length;
    const up = avg < st.mid;
    const pts = items.map(it => ({ x: up ? it.x + g * 0.68 * 0.92 : it.x - g * 0.68 * 0.92, y: it.y, base: figBase(it.n.beats).base }));
    const L = g * 3.3;
    let y1 = pts[0].y + (up ? -L : L), y2 = pts[pts.length - 1].y + (up ? -L : L);
    if (Math.abs(y2 - y1) > g) y2 = y1 + Math.sign(y2 - y1) * g;
    const x1 = pts[0].x, x2 = pts[pts.length - 1].x;
    const lineY = x => y1 + (y2 - y1) * (x - x1) / ((x2 - x1) || 1);
    let shift = 0;
    for (const p of pts) {
      const len = up ? p.y - lineY(p.x) : lineY(p.x) - p.y;
      if (len < g * 2.6) shift = Math.max(shift, g * 2.6 - len);
    }
    y1 += up ? -shift : shift; y2 += up ? -shift : shift;
    c.strokeStyle = ink; c.lineWidth = Math.max(1.2, g * 0.12);
    for (const p of pts) { c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x, lineY(p.x)); c.stroke(); }
    const th = g * 0.48, dir = up ? 1 : -1;
    const bar = (xa, xb, off) => {
      c.beginPath();
      c.moveTo(xa, lineY(xa) + dir * off); c.lineTo(xb, lineY(xb) + dir * off);
      c.lineTo(xb, lineY(xb) + dir * (off + th)); c.lineTo(xa, lineY(xa) + dir * (off + th));
      c.closePath(); c.fill();
    };
    c.fillStyle = ink;
    bar(x1, x2, 0);
    for (let k = 0; k < pts.length; k++) {
      if (pts[k].base > 0.25) continue;
      if (pts[k + 1] && pts[k + 1].base <= 0.25) bar(pts[k].x, pts[k + 1].x, g * 0.8);
      else if (!(pts[k - 1] && pts[k - 1].base <= 0.25)) {
        const d = k > 0 ? -1 : 1;
        bar(Math.min(pts[k].x, pts[k].x + d * g * 1.1), Math.max(pts[k].x, pts[k].x + d * g * 1.1), g * 0.8);
      }
    }
  }

  function drawRest(c, x, beats, g, st, ink) {
    const y = st.y;
    c.fillStyle = ink; c.strokeStyle = ink;
    if (beats >= 4) c.fillRect(x - g * 0.6, y(36), g * 1.2, g * 0.5);
    else if (beats >= 2) c.fillRect(x - g * 0.6, y(34) - g * 0.5, g * 1.2, g * 0.5);
    else if (beats >= 1) {
      c.lineWidth = g * 0.3; c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(x - g * 0.2, y(37)); c.lineTo(x + g * 0.35, y(35.6)); c.lineTo(x - g * 0.3, y(34.2));
      c.lineTo(x + g * 0.3, y(32.6)); c.stroke();
      c.beginPath(); c.arc(x, y(32.2), g * 0.3, 0.5, 3.6); c.stroke();
    } else {
      c.beginPath(); c.arc(x - g * 0.3, y(35), g * 0.24, 0, 7); c.fill();
      c.lineWidth = Math.max(1.2, g * 0.13);
      c.beginPath(); c.moveTo(x - g * 0.3, y(35) + g * 0.05); c.quadraticCurveTo(x + g * 0.1, y(35.2), x + g * 0.45, y(35.6));
      c.lineTo(x - g * 0.05, y(31.6)); c.stroke();
      if (beats <= 0.25) { c.beginPath(); c.arc(x - g * 0.5, y(33), g * 0.24, 0, 7); c.fill(); }
    }
  }

  function drawStaff(c, left, top, width, h, t, princess, fontFam) {
    const pad = 6;
    const paper = princess ? '#fff3fa' : '#f7f3ea';
    c.fillStyle = paper;
    roundRect(c, left + pad, top + pad, width - pad * 2, h - pad * 2, 14); c.fill();
    const grand = game.grand && game.mode !== 'guess';
    let g, staves;
    if (grand) {
      g = Math.max(5.5, Math.min(tv.role === 'tv' ? 22 : 13, (h - 18) / 17.5));
      const midT = top + 8 + g * 4.2;
      staves = [{ ...TREBLE, midY: midT }, { ...BASS, midY: midT + g * 8.4 }];
    } else {
      g = Math.max(7, Math.min(tv.role === 'tv' ? 24 : 16, (h - 26) / 12));
      staves = [{ ...TREBLE, midY: top + h * 0.46 }];
    }
    for (const st of staves) { st.y = s => st.midY - (s - st.mid) * g / 2; st.paper = paper; }
    const lineCol = princess ? '#c77dff' : '#555';
    const ink = princess ? '#3c096c' : '#1a1a1a';
    c.strokeStyle = lineCol; c.lineWidth = 1.3;
    for (const st of staves) for (let k = -4; k <= 4; k += 2) {
      c.beginPath(); c.moveTo(left + 14, st.y(st.mid + k)); c.lineTo(left + width - 14, st.y(st.mid + k)); c.stroke();
    }
    if (grand) { c.lineWidth = 2; c.beginPath(); c.moveTo(left + 14, staves[0].y(38)); c.lineTo(left + 14, staves[1].y(18)); c.stroke(); }
    // Claves
    c.fillStyle = ink; c.textAlign = 'left'; c.textBaseline = 'middle';
    const clefFont = `"Noto Music", "Segoe UI Symbol", "Apple Symbols", "Bravura", serif`;
    c.font = `${Math.round(g * 6.2)}px ${clefFont}`;
    c.fillText('𝄞', left + 18, staves[0].y(32) - g * 0.2);
    if (grand) {
      // Clave de Fa dibujada (no depende de la tipografía)
      const fy = staves[1].y(24), fx = left + 22;
      c.lineWidth = g * 0.32; c.strokeStyle = ink;
      c.beginPath(); c.arc(fx + g * 0.9, fy + g * 0.15, g * 0.95, Math.PI * 1.05, Math.PI * 0.05, false);
      c.quadraticCurveTo(fx + g * 1.7, fy + g * 2.4, fx - g * 0.1, fy + g * 3.4); c.stroke();
      c.beginPath(); c.arc(fx + g * 0.12, fy + g * 0.3, g * 0.4, 0, 7); c.fillStyle = ink; c.fill();
      c.beginPath(); c.arc(fx + g * 2.4, fy - g * 0.5, g * 0.2, 0, 7); c.arc(fx + g * 2.4, fy + g * 0.5, g * 0.2, 0, 7); c.fill();
    }
    const playX = left + Math.max(84, width * 0.2);
    const names = width > 500 && !grand;

    if (game.mode === 'guess') {
      const n = game.notes[game.idx];
      if (n && game.qStart) {
        const gg = g * 1.15, st0 = { ...staves[0], y: s => staves[0].midY - (s - 34) * gg / 2 };
        drawNote(c, left + width * 0.55, n.midi, 1, gg, st0, ink, { halo: princess ? '#ff9ad5' : '#ffd166' });
      }
      return;
    }
    // Cursor de lectura
    c.strokeStyle = princess ? '#ff4fa3' : '#e8b14a'; c.lineWidth = 3;
    c.shadowColor = c.strokeStyle; c.shadowBlur = 10;
    c.beginPath(); c.moveTo(playX, staves[0].y(44)); c.lineTo(playX, staves[staves.length - 1].y(staves.length > 1 ? 12 : 24)); c.stroke();
    c.shadowBlur = 0;
    const pxms = (left + width - 20 - playX) / 3400;
    const xOf = ms => playX + (ms - t) * pxms;
    const visible = x => x >= left + 74 && x <= left + width + 40;
    // Silencios de la melodía
    for (const r of game.rests) { const x = xOf(r.ms); if (visible(x)) drawRest(c, x, r.beats, g, staves[0], ink); }
    const g0 = game.groups[game.gidx];
    const beams = new Map();
    for (const cl of game.clusters) {
      const x = xOf(cl.ms);
      if (x > left + width + 40) break;
      if (!visible(x)) continue;
      const st = staves[grand ? cl.voice : 0];
      const mine = cl.notes[0].mine;
      const pending = cl.notes.filter(n => g0 && g0.notes.includes(n) && n.mine && !n.pressed);
      c.globalAlpha = cl.notes.every(n => n.pressed) ? 0.4 : mine ? 1 : 0.45;
      const single = cl.notes.length === 1 ? cl.notes[0] : null;
      const r = drawChord(c, x, cl.notes.map(n => n.midi), cl.beats, g, st, ink, {
        halo: pending.length ? (m => noteColor(m)) : null, haloSet: new Set(pending.map(n => n.midi)),
        noStem: !!(single && single.beam),
      });
      if (single && single.beam) {
        if (!beams.has(single.beam)) beams.set(single.beam, []);
        beams.get(single.beam).push({ ...r, n: single, alpha: c.globalAlpha, st });
      }
      if (names) {
        c.fillStyle = princess ? '#a0306e' : '#555'; c.font = `700 12px ${fontFam}`;
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(cl.notes.map(n => noteName(n.midi)).join('·'), x, top + h - 16);
      }
      c.globalAlpha = 1;
    }
    // Barras: también se dibujan si parte del grupo quedó fuera de la vista
    for (const [grp, items] of beams) {
      const all = grp.map(n => {
        const found = items.find(it => it.n === n);
        if (found) return found;
        const st = items[0].st, x = xOf(n.ms);
        return { ...noteGeom(x, n.midi, g, st), step: staffStep(n.midi), x, n, alpha: items[0].alpha, st };
      });
      c.globalAlpha = items[0].alpha;
      drawBeam(c, all, g, items[0].st, ink);
      c.globalAlpha = 1;
    }
  }

  function drawHoldBar(c, n, bottom, fontFam, caption = true) {
    const held = now() - n.pressReal;
    const k = keyScreen(n.midi);
    const w = Math.max(26, k.w - 6), x = k.x - w / 2, y = bottom - 16, bh = 9;
    const tol = holdTol(n.dur);
    const okFrom = (n.dur - tol.good) / n.dur, okTo = (n.dur + tol.good) / n.dur;
    const ratio = held / n.dur;
    const scale = Math.max(1.6, okTo + 0.1);
    c.fillStyle = 'rgba(0,0,0,.35)'; roundRect(c, x - 2, y - 2, w + 4, bh + 4, 6); c.fill();
    c.fillStyle = 'rgba(120,255,160,.35)';
    c.fillRect(x + w * okFrom / scale, y, w * (okTo - okFrom) / scale, bh);
    c.fillStyle = ratio < okFrom ? '#ffd166' : ratio <= okTo ? '#5fe38d' : '#ff6b6b';
    roundRect(c, x, y, Math.min(w, w * ratio / scale), bh, 4); c.fill();
    c.fillStyle = '#fff'; c.fillRect(x + w / scale - 1, y - 3, 2, bh + 6);
    if (!caption) return;
    const fig = figureOf(n.beats);
    c.font = `800 13px ${fontFam}`; c.textAlign = 'center'; c.textBaseline = 'bottom';
    c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.45)';
    const txt = ratio < okFrom ? `${fig.name} · ${fig.time} ⏳` : '¡Soltá! ✋';
    c.strokeText(txt, k.x, y - 4);
    c.fillStyle = '#fff';
    c.fillText(txt, k.x, y - 4);
  }

  // Fondo con estrellitas titilantes
  const SKY = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 1.8, p: Math.random() * 6 }));

  function drawLane() {
    const sr = stage.getBoundingClientRect();
    const kr = kb.getBoundingClientRect();
    const top = sr.top, bottom = kr.top, left = sr.left, width = sr.width, h = bottom - top;
    if (h <= 10) return;
    const princess = state.theme === 'princess';
    const c = fctx;
    c.save();
    c.beginPath(); c.rect(left, top, width, h); c.clip();

    const bg = c.createLinearGradient(0, top, 0, bottom);
    if (princess) { bg.addColorStop(0, '#3c096c'); bg.addColorStop(0.6, '#7b2cbf'); bg.addColorStop(1, '#ff6fb5'); }
    else { bg.addColorStop(0, '#07070b'); bg.addColorStop(1, '#1b1b26'); }
    c.fillStyle = bg; c.fillRect(left, top, width, h);
    const tt = now() / 1000;
    for (const s of SKY) {
      c.globalAlpha = (princess ? 0.35 : 0.18) + 0.35 * Math.sin(tt * 2 + s.p) ** 2;
      c.fillStyle = '#fff';
      if (princess && s.r > 1.8) drawStar(c, left + s.x * width, top + s.y * h, s.r * 2.2, s.p);
      else { c.beginPath(); c.arc(left + s.x * width, top + s.y * h, s.r, 0, 7); c.fill(); }
    }
    c.globalAlpha = 1;

    const t = gameTime();
    const fontFam = getComputedStyle(document.body).fontFamily;
    if (game.view === 'staff') drawStaff(c, left, top, width, h, t, princess, fontFam);
    else {
      const used = new Set(game.mine.map(n => n.midi));
      for (const m of used) {
        const k = keyScreen(m);
        c.fillStyle = princess ? 'rgba(255,255,255,.06)' : 'rgba(255,255,255,.04)';
        c.fillRect(k.left + 1, top, k.w - 2, h);
      }
      const hitY = bottom - 2;
      const lg = c.createLinearGradient(left, 0, left + width, 0);
      if (princess) { lg.addColorStop(0, '#ffd166'); lg.addColorStop(0.5, '#fff'); lg.addColorStop(1, '#ffd166'); }
      else { lg.addColorStop(0, '#e8b14a'); lg.addColorStop(1, '#e8b14a'); }
      c.fillStyle = lg; c.shadowColor = princess ? '#ffd1ea' : '#e8b14a'; c.shadowBlur = 12;
      c.fillRect(left, hitY - 2, width, 4);
      c.shadowBlur = 0;
      const pxms = (h - 6) / game.look;
      const g0 = game.groups[game.gidx];
      for (const n of game.mine) {
        const doneLearn = game.mode === 'learn' && n.pressed;
        if ((n.state === 'hit' || doneLearn) && t - n.ms > (game.mode === 'learn' ? n.dur : 120)) continue;
        const yBottom = hitY - (n.ms - t) * pxms;
        const hgt = Math.max(22, n.dur * pxms - 4);
        const yTop = yBottom - hgt;
        if (yTop > bottom || yBottom < top - 4) { if (n.ms - t > game.look) break; continue; }
        const k = keyScreen(n.midi);
        const pad = Math.max(2, k.w * 0.1);
        const x = k.left + pad, w = k.w - pad * 2;
        const col = noteColor(n.midi);
        c.globalAlpha = n.state === 'miss' ? 0.3 : (n.state === 'hit' || doneLearn) ? (game.mode === 'learn' ? 0.8 : 0.5) : 1;
        const isNext = game.mode === 'learn' && g0 && g0.notes.includes(n);
        c.shadowColor = col; c.shadowBlur = isNext ? 22 : 10;
        const ng = c.createLinearGradient(0, yTop, 0, yBottom);
        ng.addColorStop(0, princess ? '#fff' : col); ng.addColorStop(princess ? 0.25 : 0.6, col); ng.addColorStop(1, col);
        c.fillStyle = ng;
        roundRect(c, x, yTop, w, hgt, princess ? Math.min(14, w / 2) : 6);
        c.fill();
        c.shadowBlur = 0;
        if (princess) { c.fillStyle = 'rgba(255,255,255,.9)'; drawStar(c, x + w / 2, yBottom - 11, Math.min(8, w / 4), tt * 2); }
        if (w >= 22 && hgt >= 22) {
          c.fillStyle = princess ? '#5a0e44' : '#111';
          c.font = `700 ${Math.min(14, Math.round(w / 2.6))}px ${fontFam}`;
          c.textAlign = 'center'; c.textBaseline = 'middle';
          c.fillText(noteName(n.midi), x + w / 2, princess ? yBottom - 26 : yBottom - 12);
        }
        c.globalAlpha = 1;
      }
    }

    if (game.combo >= 20 && game.view !== 'staff') {
      const fl = c.createLinearGradient(0, bottom - h * 0.35, 0, bottom);
      const a = 0.25 + 0.12 * Math.sin(now() / 90);
      fl.addColorStop(0, 'rgba(255,120,0,0)'); fl.addColorStop(1, princess ? `rgba(255,79,163,${a})` : `rgba(255,120,0,${a})`);
      c.fillStyle = fl; c.fillRect(left, bottom - h * 0.35, width, h * 0.35);
    }
    if (game.mode === 'learn') {
      const seen = new Set();
      for (const n of [...game.holding].sort((a, b) => b.midi - a.midi)) {
        drawHoldBar(c, n, bottom, fontFam, !seen.has(n.voice));
        seen.add(n.voice);
      }
    }

    if (t < LEAD && game.mode !== 'guess') {
      const sec = Math.ceil((LEAD - t) / (LEAD / 3));
      const txt = t > LEAD - 300 ? '¡Ya!' : String(Math.max(1, sec));
      c.font = `800 ${Math.round(h * 0.4)}px ${fontFam}`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = princess ? '#fff' : '#e8b14a';
      c.globalAlpha = 0.85; c.shadowColor = princess ? '#ff6fb5' : '#000'; c.shadowBlur = 18;
      c.fillText(txt, left + width / 2, top + h / 2);
      c.shadowBlur = 0; c.globalAlpha = 1;
    }
    const onPaper = game.view === 'staff';
    const msgCol = onPaper ? (princess ? '#7b2cbf' : '#333') : 'rgba(255,255,255,.85)';
    let msg = '';
    if (game.mode === 'guess' && game.qStart) msg = princess ? '🔮 ¿Qué nota es? ✨' : '¿Qué nota es?';
    if (game.mode === 'learn' && game.waiting) {
      const g0 = game.groups[game.gidx];
      const minePending = g0 && g0.notes.some(n => n.mine && !n.pressed);
      if (g0 && !minePending) msg = duo.hand === 'right' ? 'Esperando a la mano izquierda… 👈' : 'Esperando a la mano derecha… 👉';
      else if (g0 && g0.notes.filter(n => n.mine).length > 1) msg = princess ? '✨ ¡Tocá juntas las teclas que brillan! ✨' : 'Tocá juntas las teclas que brillan';
      else msg = princess ? '✨ Tocá la tecla que brilla ✨' : 'Tocá la tecla que brilla';
    }
    if (msg) {
      c.font = `700 ${onPaper && game.grand ? 13 : 16}px ${fontFam}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = msgCol;
      c.fillText(msg, left + width / 2, top + (onPaper && game.grand ? h - 14 : 22));
    }
    c.restore();
  }

  function pause(fromRemote) {
    if (!game.active || game.paused || game.ended) return;
    game.paused = true;
    game.pausedHold = game.hold;
    game.hold = gameTime();
    for (const m of [...held]) noteOff(m);
    show('pauseOverlay');
    if (game.duo && fromRemote !== true) duoSend({ t: 'pause' });
    if (game.tv) tvBroadcast({ t: 'paused' });
  }
  function resume(fromRemote) {
    if (!game.paused) return;
    hide('pauseOverlay');
    const t = game.hold;
    game.paused = false;
    if (game.waiting) game.hold = game.pausedHold ?? t;
    else { game.hold = null; game.start = now() - t; }
    if (game.duo && fromRemote !== true) duoSend({ t: 'resume' });
    if (game.tv) tvBroadcast({ t: 'resumed' });
  }
  function quitGame() {
    if (game.duo && game.active) duoSend({ t: 'quit' });
    hideAll();
    endGameUI();
  }

  // ---- Jugadores (¿Quién juega?) ----
  const ANIMALS = ['unicorn', 'horse', 'fox', 'cat', 'dog', 'panda', 'rabbit', 'lion', 'penguin', 'frog', 'koala', 'chick', 'butterfly', 'swan'];
  const players = {
    list: store.get('players', []),
    active: store.get('activePlayers', []),
    turn: store.get('turn', 0),
    save() { store.set('players', this.list); store.set('activePlayers', this.active); store.set('turn', this.turn); },
    get(id) { return this.list.find(p => p.id === id); },
    current() {
      const act = this.active.filter(id => this.get(id));
      if (!act.length) return null;
      return this.get(act[this.turn % act.length]);
    },
  };
  const pid = () => players.current()?.id || 'dispositivo';

  // ---- Récords y estrellas (por jugador) ----
  const bestKey = (mode, id, who = pid()) => `best.${mode}.${id}.${who}`;
  const getBest = (mode, id, who) => store.get(bestKey(mode, id, who), null);
  function totalStars(who) {
    let s = 0;
    for (const song of SONGS) for (const mode of ['learn', 'rhythm']) s += (getBest(mode, song.id, who)?.stars || 0);
    for (const g of GUESS_LEVELS) s += (getBest('guess', g.id, who)?.stars || 0);
    return s;
  }
  function rankFor(stars) {
    const p = state.theme === 'princess';
    if (stars >= 60) return p ? '👑 Princesa del piano' : '👑 Leyenda del piano';
    if (stars >= 40) return '💎 Diamante';
    if (stars >= 22) return '🌟 Estrella';
    if (stars >= 8) return p ? '🦄 Pianista mágica' : '🎵 Pianista';
    return '🐣 Aprendiz';
  }
  // Los récords guardados antes de los jugadores pasan al primer jugador creado
  function migrateLegacy(toId) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const m = k && k.match(/^piano\.best\.(\w+)\.(\w+)$/);
        if (m) { const v = localStorage.getItem(k); if (!localStorage.getItem(k + '.' + toId)) localStorage.setItem(k + '.' + toId, v); }
      }
    } catch {}
  }

  // ---- Sonidos de verdad (pack CC0) ----
  const SFX = {};
  const SFX_FILES = ['tap', 'toggle', 'pop', 'popsmall', 'whoosh', 'whooshbig', 'sparkle', 'sparklebig', 'combo', 'star', 'fail', 'applause', 'confetti', 'popper', 'fireworks', 'coin', 'sting', 'start', 'appear'];
  let sfxLoading = null;
  function loadSfx() {
    if (sfxLoading || !ctx) return sfxLoading;
    sfxLoading = Promise.all(SFX_FILES.map(async n => {
      try {
        const res = await fetch('sfx/' + n + '.mp3');
        const arr = await res.arrayBuffer();
        SFX[n] = await new Promise((ok, ko) => ctx.decodeAudioData(arr, ok, ko));
      } catch {}
    }));
    return sfxLoading;
  }
  function play(name, vol = 0.6, rate = 1) {
    if (!ctx || !SFX[name] || (tv.role === 'tv' && tv.sound === 'off')) return;
    const src = ctx.createBufferSource(); src.buffer = SFX[name]; src.playbackRate.value = rate;
    const g = ctx.createGain(); g.gain.value = vol;
    src.connect(g).connect(master); src.start();
  }

  // ---- Música del menú (original, con instrumentos reales) ----
  const music = { buf: null, src: null, gain: null, on: store.get('menuMusic', true), loading: null };
  async function musicStart() {
    if (!music.on || !ctx || music.src || (tv.role === 'tv' && tv.sound === 'off')) return;
    if (!music.buf) {
      music.loading ||= fetch('music/menu.mp3').then(r => r.arrayBuffer()).then(a => new Promise((ok, ko) => ctx.decodeAudioData(a, ok, ko))).then(b => { music.buf = b; }).catch(() => {});
      await music.loading;
      if (!music.buf || !$('pickerOverlay').classList.contains('show') || music.src) return;
    }
    const src = ctx.createBufferSource(); src.buffer = music.buf; src.loop = true;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, ctx.currentTime); g.gain.linearRampToValueAtTime(0.42, ctx.currentTime + 1.2);
    src.connect(g).connect(master); src.start();
    music.src = src; music.gain = g;
  }
  function musicStop() {
    if (!music.src) return;
    const s = music.src, g = music.gain;
    music.src = null;
    try { g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setValueAtTime(g.gain.value, ctx.currentTime); g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.5); s.stop(ctx.currentTime + 0.55); } catch {}
  }

  // ---- Fondo animado del menú ----
  const BG_IMGS = ['note', 'notes', 'star', 'sparkles', 'balloon', 'butterfly', 'heartribbon', 'glowstar', 'blossom'].map(n => { const i = new Image(); i.src = 'img/' + n + '.webp'; return i; });
  const menuBg = { raf: 0, items: [], t0: 0 };
  function menuBgStart() {
    const cv = $('menuBg'), c = cv.getContext('2d');
    const fit = () => { const d = Math.min(2, window.devicePixelRatio || 1); cv.width = cv.clientWidth * d; cv.height = cv.clientHeight * d; c.setTransform(d, 0, 0, d, 0, 0); };
    fit();
    if (!menuBg.items.length) for (let i = 0; i < 26; i++) menuBg.items.push({ x: Math.random(), y: Math.random(), z: 0.4 + Math.random() * 0.9, r: Math.random() * 6, img: BG_IMGS[i % BG_IMGS.length], s: Math.random() * 6 });
    cancelAnimationFrame(menuBg.raf);
    const frame = () => {
      if (!$('pickerOverlay').classList.contains('show')) return;
      if (cv.width !== Math.round(cv.clientWidth * Math.min(2, window.devicePixelRatio || 1))) fit();
      const w = cv.clientWidth, h = cv.clientHeight, t = now() / 1000;
      const p = state.theme === 'princess';
      const g = c.createLinearGradient(0, 0, w, h);
      if (p) { g.addColorStop(0, '#3c096c'); g.addColorStop(0.45, '#9d4edd'); g.addColorStop(1, '#ff6fb5'); }
      else { g.addColorStop(0, '#0b0b1e'); g.addColorStop(0.5, '#1f1147'); g.addColorStop(1, '#0d3b66'); }
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      // auroras
      for (let k = 0; k < 3; k++) {
        const cx = w * (0.2 + 0.3 * k + 0.08 * Math.sin(t * 0.3 + k)), cy = h * (0.3 + 0.25 * Math.cos(t * 0.25 + k * 2));
        const rg = c.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.45);
        const col = p ? ['rgba(255,214,102,.22)', 'rgba(123,223,242,.20)', 'rgba(255,154,213,.25)'][k] : ['rgba(232,177,74,.18)', 'rgba(70,179,255,.16)', 'rgba(192,101,255,.16)'][k];
        rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = rg; c.fillRect(0, 0, w, h);
      }
      // destellos
      for (let i = 0; i < 40; i++) {
        const x = (i * 97.3 % 1) * w, y = (i * 61.7 % 1) * h;
        c.globalAlpha = 0.25 + 0.5 * Math.sin(t * 2 + i) ** 2;
        c.fillStyle = '#fff'; c.beginPath(); c.arc((x + i * 37) % w, (y + i * 53) % h, 1.4, 0, 7); c.fill();
      }
      // dibujos 3D que flotan
      for (const it of menuBg.items) {
        it.y -= 0.0006 * it.z; if (it.y < -0.15) { it.y = 1.1; it.x = Math.random(); }
        const size = 26 + 46 * it.z;
        const x = it.x * w + Math.sin(t * 0.8 + it.s) * 18 * it.z, y = it.y * h;
        c.globalAlpha = 0.35 + 0.4 * it.z / 1.3;
        c.save(); c.translate(x, y); c.rotate(Math.sin(t + it.r) * 0.3);
        if (it.img.complete && it.img.naturalWidth) c.drawImage(it.img, -size / 2, -size / 2, size, size);
        c.restore();
      }
      c.globalAlpha = 1;
      menuBg.raf = requestAnimationFrame(frame);
    };
    frame();
  }

  // ---- Selector / menú ----
  let pickMode = store.get('pickMode', 'learn');
  let pickLevel = store.get('pickLevel', 1);
  let pickCat = store.get('pickCat', 'kids');
  $('tempo').value = store.get('tempo', 1);
  const IMG = n => `img/${n}.webp`;
  const COVER_BG = ['linear-gradient(135deg,#ffafcc,#cdb4db)', 'linear-gradient(135deg,#a2d2ff,#bde0fe)', 'linear-gradient(135deg,#ffd6a5,#fdffb6)', 'linear-gradient(135deg,#caffbf,#9bf6ff)', 'linear-gradient(135deg,#ffc6ff,#bdb2ff)', 'linear-gradient(135deg,#ffadad,#ffd6a5)'];
  const starsHtml = st => [0, 1, 2].map(i => `<img src="img/star.webp" class="${i < st ? '' : 'off'}" alt="">`).join('');

  function renderPlayers() {
    const row = $('playersRow');
    row.innerHTML = '';
    const cur = players.current();
    for (const p of players.list) {
      const b = document.createElement('button');
      const on = players.active.includes(p.id);
      b.className = 'pbubble' + (on ? ' on' : '') + (cur && cur.id === p.id && players.active.length > 1 ? ' turn' : '');
      b.innerHTML = `<img src="${IMG(p.animal)}" alt="">${p.name}<small>⭐ ${totalStars(p.id)}</small>`;
      b.onclick = () => {
        play('toggle', 0.5);
        if (on) players.active = players.active.filter(x => x !== p.id);
        else players.active.push(p.id);
        players.save(); renderPicker();
      };
      row.appendChild(b);
    }
    const add = document.createElement('button');
    add.className = 'pbubble add' + (players.list.length ? '' : ' pulse');
    add.innerHTML = `<img src="${IMG('plus')}" alt="">${players.list.length ? 'Nuevo' : '¡Creá tu jugador!'}`;
    add.onclick = () => openPlayer(null);
    row.appendChild(add);
    if (players.list.length) {
      const ed = document.createElement('button');
      ed.className = 'pbubble edit';
      ed.innerHTML = `<img src="${IMG('pencil')}" alt="">Editar`;
      ed.onclick = () => openPlayer(players.current() || players.list[0]);
      row.appendChild(ed);
    }
    const act = players.active.filter(id => players.get(id));
    $('turnInfo').textContent = !players.list.length ? '¡Primero creá tu jugador! 👆'
      : !act.length ? 'Tocá tu burbuja para jugar 👆'
      : act.length > 1 ? `Le toca a ${cur.name} · después ${players.get(act[(players.turn + 1) % act.length]).name}` : `Juega ${cur.name}`;
  }

  function renderPicker() {
    const cur = players.current();
    const ts = cur ? totalStars() : 0;
    $('rank').textContent = cur ? `⭐ ${ts} · ${rankFor(ts)}` : '';
    $('rank').hidden = !cur;
    if (duo.connected && pickMode === 'guess') pickMode = 'learn';
    for (const b of $('modeSeg').children) {
      b.classList.toggle('on', b.dataset.mode === pickMode);
      if (b.dataset.mode === 'guess') b.hidden = duo.connected;
    }
    $('btnDuo').textContent = duo.connected ? (duo.hand === 'right' ? '📱📱 Vos: 👉 Mano derecha' : '📱📱 Vos: 👈 Mano izquierda') : '📱📱 Dos manos';
    $('btnDuo').classList.toggle('on', duo.connected);
    const bg = store.get('bg', 'off');
    $('btnBg').textContent = { off: '🥁 Fondo: nada', metro: '🥁 Metrónomo', base: '🥁 Base suave' }[bg];
    $('btnBg').classList.toggle('on', bg !== 'off');
    $('btnBg').hidden = pickMode === 'guess';
    $('btnMusic').textContent = music.on ? '🔊' : '🔇';
    $('catTabs').hidden = pickMode === 'guess';
    for (const b of $('catTabs').children) b.classList.toggle('on', b.dataset.cat === pickCat);
    $('levelTabs').hidden = pickMode !== 'guess' && pickCat === 'mias';
    for (const b of $('levelTabs').querySelectorAll('button[data-level]')) b.classList.toggle('on', +b.dataset.level === pickLevel);
    $('tempoLbl').textContent = Math.round(tempoVal() * 100) + '%';
    $('tempoBox').style.visibility = pickMode === 'guess' ? 'hidden' : '';
    $('viewSeg').hidden = pickMode !== 'learn';
    const view = store.get('view', 'blocks');
    for (const b of $('viewSeg').children) b.classList.toggle('on', b.dataset.view === view);
    renderPlayers();
    const list = $('songList');
    list.innerHTML = '';
    let i = 0;
    const card = (cls, img, inner, onClick, delay) => {
      const el = document.createElement('div');
      el.className = 'song ' + cls;
      el.style.animationDelay = (delay * 0.04) + 's';
      el.innerHTML = `<div class="cover" style="background:${COVER_BG[delay % COVER_BG.length]}"><img src="${IMG(img)}" alt=""></div><div class="sinfo">${inner}</div>`;
      el.addEventListener('click', onClick);
      list.appendChild(el);
      return el;
    };
    if (pickMode === 'guess') {
      const g = GUESS_LEVELS[pickLevel - 1];
      const best = getBest('guess', g.id);
      card('wide', 'crystal', `<div class="nm">▶ ${g.name}</div><div class="ds">${g.desc}. Aparece una nota en el pentagrama: ¡tocá la tecla correcta!</div>
        <div class="st">${starsHtml(best?.stars || 0)}</div><div class="bs">${best ? 'Récord: ' + best.score.toLocaleString('es-AR') : '¡Nuevo!'}</div>`, () => tryStart(g, 'guess'), 0);
      numberize();
      return;
    }
    const songs = SONGS.filter(s => (s.cat || 'kids') === pickCat && (pickCat === 'mias' || s.level === pickLevel));
    if (pickCat === 'mias') {
      card('add', 'notes', `<div class="nm">🔴 Grabar canción</div><div class="ds">Tocala en el piano (o en un teclado MIDI) y queda como lección</div>`, () => recEnter('right'), i++);
      card('add', 'plus', `<div class="nm">Cargar canción</div><div class="ds">Elegí un archivo MIDI (.mid) y se vuelve lección</div>`, () => $('midiFile').click(), i++);
    }
    for (const s of songs) {
      const best = getBest(pickMode, s.id);
      const hands = s.level === 3 || duo.connected ? '<span class="badge2">🙌 dos manos</span>' : '';
      const el = card('', s.img || 'notes', `<div class="nm">${s.name}</div><div class="st">${starsHtml(best?.stars || 0)}</div>
        <div class="bs">${best ? 'Récord: ' + best.score.toLocaleString('es-AR') : '¡Nueva!'}</div>`, () => tryStart(s, pickMode), i++);
      el.querySelector('.cover').insertAdjacentHTML('beforeend', `<button class="pv" title="Escuchar">🎧</button>${hands}`);
      el.querySelector('.pv').addEventListener('click', e => { e.stopPropagation(); togglePreview(s, e.currentTarget); });
      if (s.cat === 'mias') {
        el.querySelector('.cover').insertAdjacentHTML('beforeend', '<button class="del" title="Borrar">🗑️</button>');
        el.querySelector('.del').addEventListener('click', e => { e.stopPropagation(); deleteMySong(s.id); });
      }
    }
    if (!songs.length && pickCat !== 'mias') list.insertAdjacentHTML('beforeend', '<div class="empty">No hay canciones en este nivel todavía. ¡Probá otro! 🎵</div>');
    numberize();
  }

  // Antes de jugar hay que elegir quién juega
  function tryStart(song, mode) {
    const padOnly = tv.role === 'pad' && tv.connected;
    if (!players.list.length && !padOnly) { play('fail', 0.4); toast('¡Primero creá tu jugador! 👆', 2500); openPlayer(null); return; }
    if (players.list.length && !players.active.filter(id => players.get(id)).length) {
      players.active = [players.current()?.id || players.list[0].id]; players.save();
    }
    store.set('lastSong', song.id);
    play('start', 0.55);
    musicStop();
    startGame(song, mode);
  }

  $('modeSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    play('toggle', 0.5);
    pickMode = b.dataset.mode; store.set('pickMode', pickMode); renderPicker();
  });
  $('catTabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    play('whoosh', 0.5);
    pickCat = b.dataset.cat; store.set('pickCat', pickCat); renderPicker();
  });
  $('viewSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    play('tap', 0.5);
    store.set('view', b.dataset.view); renderPicker();
  });
  $('btnBg').onclick = () => {
    const order = ['off', 'metro', 'base'];
    const next = order[(order.indexOf(store.get('bg', 'off')) + 1) % 3];
    store.set('bg', next); renderPicker();
    if (next !== 'off') {
      initAudio();
      const t = ctx.currentTime + 0.05;
      if (next === 'metro') { bgClick(t, true); bgClick(t + 0.3, false); }
      else { bgKick(t); bgHat(t + 0.3); }
    }
    if (tv.role === 'pad' && tv.connected && next !== 'off') toast('En modo tele, el fondo suena en la tele (activá su sonido 🔊)', 3500);
  };
  $('levelTabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-level]'); if (!b) return;
    play('whoosh', 0.45);
    pickLevel = +b.dataset.level; store.set('pickLevel', pickLevel); renderPicker();
  });
  $('tempo').addEventListener('input', e => {
    store.set('tempo', parseFloat(e.target.value));
    $('tempoLbl').textContent = Math.round(parseFloat(e.target.value) * 100) + '%';
  });
  $('btnMusic').onclick = () => {
    music.on = !music.on; store.set('menuMusic', music.on);
    if (music.on) musicStart(); else musicStop();
    renderPicker();
  };
  $('menuFull').onclick = () => fsEl() ? exitFullscreen() : enterFullscreen();
  $('hudFull').onclick = () => fsEl() ? exitFullscreen() : enterFullscreen();
  function openPicker() {
    initAudio();
    loadSfx();
    hideAll();
    if (game.active) endGameUI();
    renderPicker();
    show('pickerOverlay');
    play('whooshbig', 0.4);
    menuBgStart();
    musicStart();
  }
  $('btnPlay').onclick = openPicker;
  $('pickClose').onclick = () => { stopPreview(); musicStop(); play('tap', 0.5); hide('pickerOverlay'); };

  // ---- Editor de jugador ----
  let editing = null, editAnimal = 'unicorn';
  function openPlayer(p) {
    editing = p;
    editAnimal = p?.animal || ANIMALS[players.list.length % ANIMALS.length];
    $('pTitle').textContent = p ? 'Editar jugador' : '¿Quién sos?';
    $('pName').value = p?.name || '';
    $('pReset').hidden = !p; $('pDelete').hidden = !p;
    const box = $('pAnimals'); box.innerHTML = '';
    for (const a of ANIMALS) {
      const b = document.createElement('button');
      b.innerHTML = `<img src="${IMG(a)}" alt="">`;
      b.classList.toggle('on', a === editAnimal);
      b.onclick = () => { editAnimal = a; play('pop', 0.5); for (const x of box.children) x.classList.toggle('on', x === b); };
      box.appendChild(b);
    }
    show('playerOverlay');
    setTimeout(() => { if (!document.body.classList.contains('tvkeys')) $('pName').focus(); }, 50);
  }
  $('pSave').onclick = () => {
    const name = $('pName').value.trim() || (editing ? editing.name : 'Jugador ' + (players.list.length + 1));
    if (editing) { editing.name = name; editing.animal = editAnimal; }
    else {
      const p = { id: 'p' + Date.now().toString(36), name, animal: editAnimal };
      if (!players.list.length) migrateLegacy(p.id);
      players.list.push(p);
      players.active.push(p.id);
    }
    players.save();
    play('sparkle', 0.6);
    hide('playerOverlay'); renderPicker();
  };
  $('pCancel').onclick = () => { hide('playerOverlay'); numberize(); };
  $('pReset').onclick = () => {
    if (!editing || !confirm(`¿Borrar todos los puntajes y estrellas de ${editing.name}?`)) return;
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('piano.best.') && k.endsWith('.' + editing.id)) keys.push(k); }
      keys.forEach(k => localStorage.removeItem(k));
    } catch {}
    toast('Puntajes reiniciados', 2000);
    hide('playerOverlay'); renderPicker();
  };
  $('pDelete').onclick = () => {
    if (!editing || !confirm(`¿Borrar a ${editing.name}?`)) return;
    players.list = players.list.filter(p => p !== editing);
    players.active = players.active.filter(id => id !== editing.id);
    players.save();
    hide('playerOverlay'); renderPicker();
  };
  $('pName').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') $('pSave').click(); });
  $('pName').addEventListener('keyup', e => e.stopPropagation());

  // ---- Importar canciones MIDI ----
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const midiName = m => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
  function parseMidi(buf) {
    const d = new DataView(buf); let p = 0;
    const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
    const u32 = () => { const v = d.getUint32(p); p += 4; return v; };
    const u16 = () => { const v = d.getUint16(p); p += 2; return v; };
    if (str(4) !== 'MThd') throw new Error('No es un archivo MIDI');
    const hl = u32(); u16(); const ntr = u16(), div = u16(); p += hl - 6;
    if (div & 0x8000) throw new Error('Este MIDI usa un formato de tiempo que no se puede leer');
    let tempo = 500000, tempoSet = false;
    const parts = new Map();
    for (let t = 0; t < ntr && p < d.byteLength - 8; t++) {
      const id = str(4), len = u32(), end = p + len;
      if (id !== 'MTrk') { p = end; continue; }
      let tick = 0, run = 0; const on = {};
      const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
      while (p < end) {
        tick += vlq();
        let st = d.getUint8(p);
        if (st < 0x80) st = run; else { p++; if (st < 0xf0) run = st; }
        if (st === 0xff) {
          const mt = d.getUint8(p++), ml = vlq();
          if (mt === 0x51 && !tempoSet) { tempo = (d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2); tempoSet = true; }
          p += ml; continue;
        }
        if (st === 0xf0 || st === 0xf7) { p += vlq(); continue; }
        const type = st & 0xf0, ch = st & 0x0f;
        if (type === 0x90 || type === 0x80) {
          const n = d.getUint8(p++), v = d.getUint8(p++), key = ch * 128 + n;
          if (type === 0x90 && v > 0) (on[key] ||= []).push(tick);
          else {
            const s = on[key]?.shift();
            if (s !== undefined && ch !== 9) {
              const pk = t + ':' + ch;
              if (!parts.has(pk)) parts.set(pk, []);
              parts.get(pk).push({ midi: n, start: s / div, end: tick / div });
            }
          }
          continue;
        }
        p += (type === 0xc0 || type === 0xd0) ? 1 : 2;
      }
      p = end;
    }
    return { bpm: Math.round(60e6 / tempo), parts: [...parts.values()].filter(n => n.length >= 2) };
  }
  const FIGS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
  const q4 = b => Math.round(b * 4) / 4;
  function fillRest(tokens, beats) {
    let r = Math.round(beats * 4) / 4;
    while (r >= 0.25) { const f = [...FIGS].reverse().find(x => x <= r + 1e-6); tokens.push('R:' + f); r = Math.round((r - f) * 4) / 4; }
  }
  // Convierte una parte en el formato de canciones: "NOTA:duración" (los acordes con +)
  function partToString(notes, t0, maxNotes, melody) {
    const groups = new Map();
    for (const n of notes) {
      const s = q4(n.start - t0); if (s < 0) continue;
      if (!groups.has(s)) groups.set(s, []);
      groups.get(s).push(n);
    }
    const starts = [...groups.keys()].sort((a, b) => a - b).slice(0, maxNotes);
    const tokens = []; let cur = 0;
    starts.forEach((s, i) => {
      if (s > cur) fillRest(tokens, s - cur);
      let g = groups.get(s).sort((a, b) => b.midi - a.midi);
      g = melody ? [g[0]] : g.slice(-3);
      const next = starts[i + 1] ?? Infinity;
      let want = Math.max(0.25, q4(Math.max(...g.map(n => n.end - n.start))));
      const room = next - s;
      // Legato: si el hueco hasta la próxima nota es chico, la nota dura hasta ahí (al tocar se suelta un poquito antes)
      if (room !== Infinity && room <= 4 && room - want <= Math.max(0.25, want * 0.5)) want = room;
      const dur = [...FIGS].reverse().find(f => f <= Math.min(want, room) + 1e-6) || 0.25;
      tokens.push(g.map(n => midiName(Math.max(21, Math.min(108, n.midi)))).join('+') + ':' + dur);
      cur = s + dur;
      if (dur < room && room !== Infinity) { fillRest(tokens, Math.min(room, 64) - dur); cur = s + Math.min(room, 64); }
    });
    return { str: tokens.join(' '), len: cur };
  }
  function midiToSong(buf, fileName) {
    const { bpm, parts } = parseMidi(buf);
    if (!parts.length) throw new Error('No encontré notas en el archivo');
    const avg = ps => ps.reduce((a, n) => a + n.midi, 0) / ps.length;
    const sorted = parts.slice().sort((a, b) => avg(b) - avg(a));
    const mel = sorted.find(ps => ps.length >= 6) || sorted[0];
    const low = sorted[sorted.length - 1];
    const bass = low !== mel && avg(low) < avg(mel) - 5 ? low : null;
    const t0 = Math.floor(Math.min(...mel.map(n => n.start)));
    const m = partToString(mel, t0, 220, true);
    let b = bass ? partToString(bass.filter(n => n.start - t0 < m.len), t0, 400, false) : { str: '', len: 0 };
    const total = Math.max(m.len, b.len);
    const mt = [m.str]; if (total > m.len) fillRest(mt, total - m.len);
    const bt = b.str ? [b.str] : []; if (total > b.len) fillRest(bt, total - b.len);
    return {
      id: 'mid_' + Date.now().toString(36), cat: 'mias', img: 'notes', meter: 4, pickup: 0,
      name: fileName.replace(/\.(mid|midi)$/i, '').replace(/[_-]+/g, ' ').slice(0, 40) || 'Mi canción',
      emoji: '🎼', level: 2, bpm: Math.max(40, Math.min(200, bpm)),
      notes: mt.join(' '), bass: bt.join(' '),
    };
  }
  $('midiFile').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const raw = midiToSong(await f.arrayBuffer(), f.name);
      const mine = store.get('mySongs', []); mine.push(raw); store.set('mySongs', mine);
      SONGS.push(prepSong(raw));
      play('sparklebig', 0.6);
      toast(`🎼 "${raw.name}" lista para aprender`, 3000);
      renderPicker();
    } catch (err) { play('fail', 0.5); toast('No pude leer ese archivo: ' + err.message, 4000); }
  });
  function deleteMySong(id) {
    const s = SONGS.find(x => x.id === id);
    if (!s || !confirm(`¿Borrar "${s.name}"?`)) return;
    store.set('mySongs', store.get('mySongs', []).filter(x => x.id !== id));
    SONGS.splice(SONGS.indexOf(s), 1);
    renderPicker();
  }

  // ================== Modo grabar: tocar una canción y guardarla como lección ==================
  const rec = { phase: 'idle', bpm: store.get('recBpm', 90), metro: true, t0: 0, open: new Map(), notes: [], hand: 'right',
    draft: { notes: '', bass: '' }, timer: null, nextBeat: 0, playback: [], sel: -1, editHand: 'right', cover: 'notes' };
  const recMsb = () => 60000 / rec.bpm;

  // Teclado MIDI de verdad (USB o Bluetooth), si el navegador lo permite
  let midiAccess = null;
  async function initMidiInput() {
    if (midiAccess || !navigator.requestMIDIAccess) return;
    try {
      midiAccess = await navigator.requestMIDIAccess();
      const hook = () => {
        for (const inp of midiAccess.inputs.values()) {
          inp.onmidimessage = e => {
            const [st, n, v] = e.data; const type = st & 0xf0;
            if (n < FIRST || n > LAST) return;
            if (type === 0x90 && v > 0) noteOn(n);
            else if (type === 0x80 || (type === 0x90 && v === 0)) noteOff(n);
          };
        }
      };
      hook();
      midiAccess.onstatechange = () => { hook(); };
      if ([...midiAccess.inputs.values()].length) toast('🎹 Teclado MIDI conectado', 2500);
    } catch {}
  }

  function recEnter(hand = 'right') {
    stopPreview(); musicStop(); hideAll();
    initAudio(); initMidiInput();
    rec.hand = hand; rec.phase = 'idle';
    if (hand === 'right') rec.draft = { notes: '', bass: '' };
    document.body.classList.add('recmode');
    $('bar').hidden = true; $('recbar').hidden = false;
    $('recBpm').value = rec.bpm; $('recBpmLbl').textContent = rec.bpm;
    $('recBpm').disabled = hand === 'left';
    $('recHand').textContent = hand === 'right' ? '👉 Melodía (mano derecha)' : '👈 Mano izquierda (suena la melodía)';
    $('recMetro').classList.toggle('on', rec.metro);
    recStatus(hand === 'right' ? 'Elegí la velocidad y tocá ⏺' : 'Tocá ⏺: va a sonar tu melodía y tocás el acompañamiento');
    renderRecGo();
    numberize();
  }
  function recExit() {
    recStopTimers();
    rec.phase = 'idle';
    document.body.classList.remove('recmode');
    $('recbar').hidden = true; $('bar').hidden = false;
    numberize();
  }
  function recStatus(t) { $('recStatus').textContent = t; }
  function renderRecGo() {
    const b = $('recGo');
    b.textContent = rec.phase === 'idle' ? '⏺ Grabar' : '⏹ Listo';
    b.classList.toggle('recording', rec.phase !== 'idle');
  }
  function recStopTimers() {
    clearInterval(rec.timer); rec.timer = null;
    rec.playback.forEach(clearTimeout); rec.playback = [];
  }

  function recStart() {
    initAudio();
    rec.notes = []; rec.open.clear();
    const msb = recMsb();
    rec.t0 = now() + 300 + msb * 4;           // 4 tiempos de cuenta
    rec.nextBeat = -4;
    rec.phase = 'count';
    renderRecGo();
    // Metrónomo (y la cuenta), agendado con el reloj del audio
    rec.timer = setInterval(() => {
      const t = now();
      if (rec.phase === 'count' && t >= rec.t0) rec.phase = 'rec';
      while (rec.t0 + rec.nextBeat * msb < t + 120) {
        const b = rec.nextBeat++, at = rec.t0 + b * msb;
        if (at < t - 30) continue;
        if (rec.metro || b < 0) bgClick(ctx.currentTime + Math.max(0, (at - t) / 1000), ((b % 4) + 4) % 4 === 0);
      }
      const beat = (t - rec.t0) / msb;
      recStatus(beat < 0 ? `Preparados… ${Math.ceil(-beat)}` : `⏺ Grabando · compás ${Math.floor(beat / 4) + 1}`);
    }, 25);
    // Para la mano izquierda suena la melodía grabada
    if (rec.hand === 'left' && rec.draft.notes) {
      const mel = parseVoice(rec.draft.notes, 0);
      for (const n of mel.notes) {
        rec.playback.push(setTimeout(() => startVoice(n.midi, 0.55), rec.t0 - now() + n.beat * msb));
        rec.playback.push(setTimeout(() => stopVoice(n.midi, 0.25), rec.t0 - now() + (n.beat + n.beats) * msb - 20));
      }
      rec.playback.push(setTimeout(() => { if (rec.phase !== 'idle') recFinish(); }, rec.t0 - now() + (mel.length + 1) * msb));
    }
  }
  function recNoteOn(m) { if (rec.phase === 'rec' || rec.phase === 'count') rec.open.set(m, now()); }
  function recNoteOff(m) {
    const s = rec.open.get(m); if (s === undefined) return;
    rec.open.delete(m);
    const msb = recMsb();
    rec.notes.push({ midi: m, start: Math.max(0, (s - rec.t0) / msb), end: Math.max(0.25, (now() - rec.t0) / msb) });
  }
  function recFinish() {
    for (const m of [...rec.open.keys()]) recNoteOff(m);
    recStopTimers();
    rec.phase = 'idle';
    renderRecGo();
    if (!rec.notes.length) { recStatus('No se grabó ninguna nota. Probá de nuevo ⏺'); return; }
    const part = partToString(rec.notes, 0, 400, false);
    if (rec.hand === 'right') rec.draft = { notes: part.str, bass: '' };
    else rec.draft.bass = part.str;
    recExit();
    rec.editHand = rec.hand; rec.sel = -1;
    openRecEditor();
  }

  // ---- Editor: corregir notas, escuchar, nombre y tapa ----
  const COVERS = ['notes', 'horse', 'unicorn', 'star', 'heartribbon', 'butterfly', 'rainbow', 'snowflake', 'crown', 'rose'];
  const tokList = () => (rec.draft[rec.editHand === 'right' ? 'notes' : 'bass'] || '').trim().split(/\s+/).filter(Boolean);
  const setTokList = l => { rec.draft[rec.editHand === 'right' ? 'notes' : 'bass'] = l.join(' '); };
  function chipLabel(tok) {
    const [nm, d] = tok.split(':'); const beats = d ? parseFloat(d) : 1;
    const f = figureOf(beats).name;
    if (nm === 'R') return `<i>silencio</i><small>${f}</small>`;
    return nm.split('+').map(x => { const m = nameToMidi(x); return noteName(m) + octaveOf(m); }).join('·') + `<small>${f}</small>`;
  }
  function openRecEditor() {
    if (!$('recName').value) $('recName').value = 'Mi canción ' + (store.get('mySongs', []).length + 1);
    for (const b of $('recTabs').children) b.classList.toggle('on', b.dataset.h === rec.editHand);
    $('recTabs').querySelector('[data-h=left]').hidden = !rec.draft.bass;
    $('recLeft').textContent = rec.draft.bass ? '👈 Volver a grabar la mano izquierda' : '👈 Grabar mano izquierda';
    const box = $('recChips'); box.innerHTML = '';
    tokList().forEach((tok, i) => {
      const b = document.createElement('button');
      b.className = 'nchip' + (i === rec.sel ? ' on' : '') + (tok.startsWith('R') ? ' rest' : '');
      b.innerHTML = chipLabel(tok);
      b.onclick = () => {
        rec.sel = rec.sel === i ? -1 : i;
        const [nm] = tok.split(':');
        if (nm !== 'R') for (const x of nm.split('+')) { const m = nameToMidi(x); startVoice(m, 0.6); setTimeout(() => stopVoice(m), 350); }
        openRecEditor();
      };
      box.appendChild(b);
    });
    $('recCtl').hidden = rec.sel < 0;
    const cv = $('recCovers'); cv.innerHTML = '';
    for (const c of COVERS) {
      const b = document.createElement('button');
      b.innerHTML = `<img src="${IMG(c)}" alt="">`;
      b.classList.toggle('on', c === rec.cover);
      b.onclick = () => { rec.cover = c; play('pop', 0.5); openRecEditor(); };
      cv.appendChild(b);
    }
    show('recOverlay');
  }
  $('recCtl').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || rec.sel < 0) return;
    const l = tokList(); const tok = l[rec.sel]; if (!tok) return;
    let [nm, d] = tok.split(':'); let beats = d ? parseFloat(d) : 1;
    const op = b.dataset.op;
    if (op === 'del') { l.splice(rec.sel, 1); rec.sel = Math.min(rec.sel, l.length - 1); }
    else if (op === 'dur') { const i = FIGS.indexOf(beats); beats = FIGS[(i + 1) % FIGS.length]; l[rec.sel] = nm + ':' + beats; }
    else if (nm !== 'R') {
      const st = op === 'up' ? 1 : -1;
      nm = nm.split('+').map(x => midiName(Math.max(FIRST, Math.min(LAST, nameToMidi(x) + st)))).join('+');
      l[rec.sel] = nm + ':' + beats;
      for (const x of nm.split('+')) { const m = nameToMidi(x); startVoice(m, 0.6); setTimeout(() => stopVoice(m), 350); }
    }
    setTokList(l); openRecEditor();
  });
  $('recTabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    rec.editHand = b.dataset.h; rec.sel = -1; openRecEditor();
  });
  // Junta melodía y mano izquierda con el mismo largo
  function draftSong() {
    const len = s => s ? parseVoice(s, 0).length : 0;
    const total = Math.max(len(rec.draft.notes), len(rec.draft.bass));
    const pad = (s) => { const t = s ? [s] : []; const l = len(s); if (total > l) fillRest(t, total - l); return t.join(' '); };
    return {
      id: 'rec_' + Date.now().toString(36), cat: 'mias', img: rec.cover, meter: 4, pickup: 0,
      name: ($('recName').value || 'Mi canción').trim().slice(0, 40), emoji: '🎼', level: 2, bpm: rec.bpm,
      notes: pad(rec.draft.notes), bass: pad(rec.draft.bass || ''),
    };
  }
  $('recPlay').onclick = e => { initAudio(); togglePreview(prepSong(draftSong()), e.currentTarget); };
  $('recLeft').onclick = () => { stopPreview(); hide('recOverlay'); recEnter('left'); };
  $('recAgain').onclick = () => { stopPreview(); hide('recOverlay'); recEnter('right'); };
  $('recDiscard').onclick = () => { if (!confirm('¿Descartar esta grabación?')) return; stopPreview(); hide('recOverlay'); rec.draft = { notes: '', bass: '' }; $('recName').value = ''; openPicker(); };
  $('recSave').onclick = () => {
    if (!rec.draft.notes) { toast('Falta grabar la melodía', 2000); return; }
    stopPreview();
    const raw = draftSong();
    const mine = store.get('mySongs', []); mine.push(raw); store.set('mySongs', mine);
    SONGS.push(prepSong(raw));
    rec.draft = { notes: '', bass: '' }; $('recName').value = '';
    hide('recOverlay');
    play('sparklebig', 0.6);
    toast(`🎼 "${raw.name}" guardada en Mis canciones`, 3000);
    pickCat = 'mias'; store.set('pickCat', 'mias');
    openPicker();
  };
  $('recName').addEventListener('keydown', e => e.stopPropagation());
  $('recName').addEventListener('keyup', e => e.stopPropagation());
  $('recGo').onclick = () => { if (rec.phase === 'idle') recStart(); else recFinish(); };
  $('recMetro').onclick = () => { rec.metro = !rec.metro; $('recMetro').classList.toggle('on', rec.metro); };
  $('recBpm').addEventListener('input', e => { rec.bpm = +e.target.value; store.set('recBpm', rec.bpm); $('recBpmLbl').textContent = rec.bpm; });
  $('recCancel').onclick = () => {
    recExit();
    if (rec.hand === 'left' && rec.draft.notes) { rec.editHand = 'right'; openRecEditor(); } else openPicker();
  };

  // ---- Control remoto de la tele: números en los botones ----
  function topScreen() {
    const shown = [...document.querySelectorAll('.overlay.show')];
    return shown[shown.length - 1] || (document.body.classList.contains('ingame') ? $('hud') : document.body.classList.contains('recmode') ? $('recbar') : $('bar'));
  }
  function numberize() {
    document.querySelectorAll('[data-k]').forEach(e => e.removeAttribute('data-k'));
    const root = topScreen(); if (!root) return;
    const els = [...root.querySelectorAll('button, .song')].filter(e => e.offsetParent !== null && !e.closest('[hidden]') && !e.classList.contains('pv') && !e.classList.contains('del') && !e.hasAttribute('data-main'));
    let n = 1;
    for (const e of els) { e.dataset.k = n++; }
  }
  let keyBuf = '', keyT = 0;
  function pressNumber(d) {
    const root = topScreen();
    if (!keyBuf && d === '0') {
      const main = root?.querySelector('[data-main]:not([hidden])');
      if (main) { main.click(); return; }
      if (root === $('pickerOverlay')) { const last = SONGS.find(s => s.id === store.get('lastSong')); if (last && pickMode !== 'guess') return tryStart(last, pickMode); }
      const first = root?.querySelector('.song[data-k], [data-k]'); first?.click();
      return;
    }
    keyBuf += d;
    clearTimeout(keyT);
    const exact = root?.querySelector(`[data-k="${keyBuf}"]`);
    const longer = [...(root?.querySelectorAll('[data-k]') || [])].some(e => e.dataset.k.length > keyBuf.length && e.dataset.k.startsWith(keyBuf));
    const fire = () => { const el = root?.querySelector(`[data-k="${keyBuf}"]`); keyBuf = ''; el?.click(); };
    if (exact && !longer) fire(); else keyT = setTimeout(fire, 900);
  }
  function goBack() {
    if ($('playerOverlay').classList.contains('show')) return $('pCancel').click();
    if (game.active && !game.ended && !$('pauseOverlay').classList.contains('show')) return isPad() ? padSend({ t: 'pause' }) : pause();
    if ($('pauseOverlay').classList.contains('show') || $('resultOverlay').classList.contains('show')) return openPicker();
    if ($('duoOverlay').classList.contains('show')) return hide('duoOverlay');
    if ($('recOverlay').classList.contains('show')) return;
    if (document.body.classList.contains('recmode')) return $('recCancel').click();
    if ($('pickerOverlay').classList.contains('show')) { if (HUB_CODE && tv.role === 'tv') return goHubTv(); return $('pickClose').click(); }
  }
  window.addEventListener('keydown', e => {
    if (e.target && e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    const kc = e.keyCode;
    let d = null;
    if (kc >= 48 && kc <= 57) d = String(kc - 48); else if (kc >= 96 && kc <= 105) d = String(kc - 96);
    if (d !== null && !e.ctrlKey && !e.metaKey) {
      document.body.classList.add('tvkeys');
      numberize();
      e.preventDefault(); e.stopImmediatePropagation();
      pressNumber(d);
      return;
    }
    if (['Backspace', 'GoBack', 'BrowserBack'].includes(e.key) || kc === 10009 || kc === 461) {
      e.preventDefault(); e.stopImmediatePropagation(); goBack();
    }
  }, true);
  if (/[?&](tv|hub)\b/.test(location.search)) document.body.classList.add('tvkeys');

  function finishGame() {
    if (game.ended) return;
    game.ended = true;
    setTargets([]);
    updateFig(null);
    const mine = game.mode === 'guess' ? game.notes : game.mine;
    const total = mine.length;
    let stars, stats;
    if (game.mode === 'learn') {
      const c = game.counts;
      const clean = mine.filter(n => !n.mist && !n.durBad).length / total;
      stars = clean >= 0.85 ? 3 : clean >= 0.6 ? 2 : 1;
      stats = [['💫', 'Tecla equivocada', game.mistakes], ['✨', 'Duración justa', c.perfect + c.good], ['⚡', 'Muy cortas', c.short], ['⏳', 'Muy largas', c.long], ['🔥', 'Combo', game.maxCombo]];
    } else if (game.mode === 'guess') {
      const first = mine.filter(n => !n.mist).length;
      stars = first / total >= 0.9 ? 3 : first / total >= 0.7 ? 2 : 1;
      const avg = game.answerTimes.length ? game.answerTimes.reduce((a, b) => a + b, 0) / game.answerTimes.length / 1000 : 0;
      stats = [['🎯', 'A la primera', first + '/' + total], ['💫', 'Errores', game.mistakes], ['⏱️', 'Promedio', avg.toFixed(1) + ' s'], ['🔥', 'Racha', game.maxCombo]];
    } else {
      const c = game.counts;
      const acc = (c.perfect + c.great * 0.8 + c.good * 0.5) / total;
      stars = acc >= 0.9 ? 3 : acc >= 0.7 ? 2 : acc >= 0.3 ? 1 : 0;
      stats = [['✨', 'Perfectos', c.perfect], ['💖', 'Genial', c.great], ['🌸', 'Bien', c.good], ['💧', 'Ups', c.miss], ['🔥', 'Combo', game.maxCombo]];
    }
    const who = players.current();
    const prev = getBest(game.mode, game.song.id);
    const record = !prev || game.score > prev.score;
    store.set(bestKey(game.mode, game.song.id), {
      score: Math.max(game.score, prev?.score || 0),
      stars: Math.max(stars, prev?.stars || 0),
    });
    game.myResult = { score: game.score, stars };
    if (game.duo) duoSend({ t: 'result', score: game.score, stars });
    if (game.tv) for (const pad of tv.pads) tvSend(pad, { t: 'end', stars, team: game.score, mine: game.padScore[pad.id] || 0, title: game.song.emoji + ' ' + game.song.name, stats });
    // Turnos: el próximo juega el siguiente de la lista
    const act = players.active.filter(id => players.get(id));
    let nextLine = '';
    if (act.length > 1) { players.turn = (players.turn + 1) % act.length; players.save(); nextLine = `Ahora le toca a ${players.current().name} 👉`; }
    showResults(stars, stats, record && game.score > 0, game.score, null, who, nextLine);
  }

  function renderDuoResult() {
    const el = $('resDuo');
    if (game.tv) {
      el.hidden = false;
      el.innerHTML = tv.pads.map(p => `${p.hand === 'right' ? '👉 Mano derecha' : '👈 Mano izquierda'}: <b>${(game.padScore[p.id] || 0).toLocaleString('es-AR')}</b>`).join(' · ');
      return;
    }
    if (!game.duo) { el.hidden = true; return; }
    el.hidden = false;
    const other = duo.hand === 'right' ? '👈 Mano izquierda' : '👉 Mano derecha';
    const p = game.partnerResult;
    if (!p) { el.textContent = `${other}: tocando…`; return; }
    const team = (game.myResult?.score || 0) + p.score;
    el.innerHTML = `${other}: <b>${p.score.toLocaleString('es-AR')}</b> ${'⭐'.repeat(p.stars)} · 🤝 Equipo: <b>${team.toLocaleString('es-AR')}</b>`;
  }

  function showResults(stars, stats, record, score = game.score, songLine = null, who = null, nextLine = '') {
    const titles = state.theme === 'princess'
      ? ['¡Seguí practicando! 🌷', '¡Bien hecho! 🌸', '¡Muy bien! 💖', '¡Increíble! 👑']
      : ['¡Seguí practicando!', '¡Bien hecho!', '¡Muy bien!', '¡Increíble!'];
    $('resTitle').textContent = (who ? who.name + ': ' : '') + titles[stars];
    $('resTrophy').src = IMG(stars === 3 ? 'trophy' : stars === 2 ? 'crown' : stars === 1 ? 'glowstar' : 'seedling');
    $('resSong').textContent = (songLine ? songLine : game.mode === 'guess' ? `${game.song.emoji} ${game.song.name}` : `${game.song.emoji} ${game.song.name} · ${game.mode === 'learn' ? 'Aprender' : 'Desafío'} · ${Math.round(game.tempo * 100)}%`) + (nextLine ? '  ·  ' + nextLine : '');
    $('resStats').innerHTML = stats.map(([e, l, v]) => `<div>${e} ${l}<b>${v}</b></div>`).join('');
    $('resRecord').hidden = !record;
    if (songLine === null) renderDuoResult();
    const starEls = [...$('resStars').children];
    starEls.forEach(s => s.classList.remove('lit'));
    show('resultOverlay');
    fx.style.zIndex = 60;
    loadSfx();
    play('sting', 0.5);
    const target = score, t0 = now();
    const step = () => {
      const k = Math.min(1, (now() - t0) / 900);
      $('resScore').textContent = Math.round(target * (1 - Math.pow(1 - k, 3))).toLocaleString('es-AR');
      if (k < 1 && $('resultOverlay').classList.contains('show')) requestAnimationFrame(step);
    };
    step();
    for (let i = 0; i < stars; i++) {
      setTimeout(() => {
        starEls[i].classList.add('lit');
        play('star', 0.55, 1 + i * 0.12);
        const r = starEls[i].getBoundingClientRect();
        sparkle(r.left + r.width / 2, r.top + r.height / 2, '#ffd166', 16, 1.3);
      }, 600 + i * 450);
    }
    const tEnd = 600 + stars * 450;
    if (stars >= 2) setTimeout(() => { confetti(stars === 3 ? 180 : 100); play(stars === 3 ? 'fireworks' : 'confetti', 0.5); if (stars === 3) play('applause', 0.45); }, tEnd);
    if (record) setTimeout(() => play('coin', 0.55), tEnd + 300);
  }

  // Escuchar la canción (las dos manos) antes de jugar
  let preview = null;
  function stopPreview() {
    if (!preview) return;
    preview.timers.forEach(clearTimeout);
    preview.btn?.classList.remove('playing');
    if (preview.btn) preview.btn.textContent = '🎧';
    for (const m of preview.on) stopVoice(m, 0.2);
    preview = null;
  }
  function togglePreview(song, btn) {
    initAudio();
    const same = preview && preview.song === song;
    stopPreview();
    if (same) return;
    const msb = 60000 / (song.bpm * tempoVal());
    preview = { song, btn, timers: [], on: new Set() };
    btn.classList.add('playing'); btn.textContent = '■';
    const p = preview;
    song.parsed.concat(song.bassParsed).forEach(n => {
      const vel = n.voice ? 0.5 : 0.78;
      p.timers.push(setTimeout(() => { startVoice(n.midi, vel); p.on.add(n.midi); }, n.beat * msb));
      p.timers.push(setTimeout(() => { stopVoice(n.midi, 0.3); p.on.delete(n.midi); }, (n.beat + n.beats) * msb - 20));
    });
    p.timers.push(setTimeout(() => { if (preview === p) stopPreview(); }, song.length * msb + 300));
  }

  // ---- Botones de pausa y resultados ----
  const isPad = () => tv.role === 'pad' && tv.connected;
  $('hudPause').onclick = () => isPad() ? padSend({ t: 'pause' }) : pause();
  $('btnResume').onclick = () => isPad() ? padSend({ t: 'resume' }) : resume();
  $('btnRestart').onclick = () => { hide('pauseOverlay'); if (isPad()) return padSend({ t: 'restart' }); const s = game.song, m = game.mode; startGame(s, m); };
  $('btnPauseSongs').onclick = () => { hide('pauseOverlay'); if (isPad()) { padSend({ t: 'lobby' }); padExitGame(); return openPicker(); } if (game.duo) duoSend({ t: 'quit' }); openPicker(); };
  $('btnQuit').onclick = () => { if (isPad()) { hideAll(); padSend({ t: 'lobby' }); return padExitGame(); } if (tv.role === 'tv') return tvLobby(); quitGame(); };
  $('btnAgain').onclick = () => { fx.style.zIndex = 30; if (isPad()) { hideAll(); return padSend({ t: 'restart' }); } if (tv.role === 'tv') return tvBegin(game.song, game.mode, game.tempo, game.view, game.bg); startGame(game.song, game.mode); };
  $('btnResSongs').onclick = () => { fx.style.zIndex = 30; if (isPad()) { padSend({ t: 'lobby' }); padExitGame(); } if (tv.role === 'tv') return tvLobby(); openPicker(); };
  $('btnResQuit').onclick = () => { fx.style.zIndex = 30; hideAll(); if (isPad()) { padSend({ t: 'lobby' }); return padExitGame(); } if (tv.role === 'tv') return tvLobby(); endGameUI(); };

  // ================== Dos dispositivos (una mano cada uno) ==================
  const PEER_PREFIX = 'pianomagico-fp-';
  // Índice PF Juegos: con ?hub=1234 la tele usa ese código y los celulares vuelven solos al índice.
  const HUB_CODE = (new URLSearchParams(location.search).get('hub') || '').replace(/\D/g, '').slice(0, 4) || null;
  const HUB_URL = 'https://pf-juegos.vercel.app';
  const goHubTv = () => { try { tvBroadcast({ t: 'home' }); } catch {} setTimeout(() => { location.href = window.PFL.u(HUB_URL + '/?tv'); }, 250); };
  const goHubPad = () => { location.href = window.PFL.u(HUB_URL + '/?j=' + HUB_CODE); };
  const duo = { peer: null, conn: null, connected: false, hand: 'right', code: null, rtt: 120, status: 'idle',
    local: new URLSearchParams(location.search).has('duotest') };

  function duoSend(msg) { try { if (duo.conn && duo.connected) duo.conn.send(msg); } catch (e) { console.warn(e); } }
  function loadPeer() {
    if (window.Peer) return Promise.resolve();
    return new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = 'js/vendor/peerjs.min.js'; s.onload = ok; s.onerror = () => ko(new Error('No se pudo cargar PeerJS'));
      document.head.appendChild(s);
    });
  }
  function duoReset() {
    try { duo.conn?.close(); } catch {}
    try { duo.peer?.destroy(); } catch {}
    duo.conn = null; duo.peer = null; duo.connected = false;
  }
  function duoError(msg) { duo.status = 'idle'; $('duoErr').textContent = msg; renderDuo(); }

  async function duoCreate() {
    duoReset();
    $('duoErr').textContent = '';
    duo.code = String(Math.floor(1000 + Math.random() * 9000));
    duo.hand = 'right'; duo.status = 'wait'; renderDuo();
    if (duo.local) return localTransport(duo.code, true);
    try { await loadPeer(); } catch (e) { return duoError('No se pudo cargar la conexión. ¿Hay internet?'); }
    const peer = new window.Peer(PEER_PREFIX + duo.code);
    duo.peer = peer;
    peer.on('connection', c => { if (duo.conn) { c.close(); return; } setupConn(c); });
    peer.on('error', e => { if (e.type === 'unavailable-id') duoCreate(); else duoError('Error de conexión (' + e.type + '). Probá de nuevo.'); });
  }
  async function duoJoin(code) {
    code = (code || '').replace(/\D/g, '');
    if (code.length !== 4) { $('duoErr').textContent = 'El código tiene 4 números.'; return; }
    duoReset();
    $('duoErr').textContent = '';
    duo.code = code; duo.hand = 'left'; duo.status = 'joining'; renderDuo();
    if (duo.local) return localTransport(code, false);
    try { await loadPeer(); } catch (e) { return duoError('No se pudo cargar la conexión. ¿Hay internet?'); }
    const peer = new window.Peer();
    duo.peer = peer;
    peer.on('open', () => setupConn(peer.connect(PEER_PREFIX + code, { reliable: true })));
    peer.on('error', e => duoError(e.type === 'peer-unavailable' ? 'No encontré esa sala. Revisá el código.' : 'Error de conexión (' + e.type + ').'));
  }
  // Transporte de prueba entre pestañas del mismo navegador (?duotest)
  function localTransport(code, host) {
    const ch = new BroadcastChannel('piano-duo-' + code);
    const me = Math.random();
    const conn = {
      _h: {}, on(ev, f) { this._h[ev] = f; },
      send(d) { ch.postMessage({ from: me, d }); },
      close() { try { ch.postMessage({ from: me, d: { t: 'bye' } }); ch.close(); } catch {} },
    };
    ch.onmessage = e => {
      if (e.data.from === me) return;
      const d = e.data.d;
      if (d.t === 'hello') { if (!duo.connected) { conn.send({ t: 'hello' }); conn._h.open?.(); } return; }
      if (d.t === 'bye') { conn._h.close?.(); return; }
      conn._h.data?.(d);
    };
    setupConn(conn);
    if (!host) conn.send({ t: 'hello' });
  }
  function setupConn(c) {
    duo.conn = c;
    c.on('open', () => {
      duo.connected = true; duo.status = 'on';
      if (duo.hand === 'right') duoSend({ t: 'hand', yours: 'left' });
      duoSend({ t: 'ping', ts: now() });
      renderDuo();
      toast('📱📱 ¡Conectados!', 2000);
      chime([hz(72), hz(79), hz(84)], 0.08, 0.1);
    });
    c.on('data', onDuoMessage);
    c.on('close', onDuoClose);
    c.on('error', onDuoClose);
  }
  function onDuoClose() {
    if (!duo.connected && !duo.conn) return;
    duo.connected = false; duo.conn = null; duo.status = 'idle';
    toast('Se desconectó el otro dispositivo', 3000);
    renderDuo();
    if (game.active && game.duo && !game.ended) {
      // Sigue solo: las notas de la otra mano se dan por tocadas
      game.duo = false;
      for (const n of game.notes) if (!n.mine) n.pressed = true;
      checkGroup();
    }
  }
  function onDuoMessage(d) {
    if (!d || !d.t) return;
    switch (d.t) {
      case 'ping': duoSend({ t: 'pong', ts: d.ts }); break;
      case 'pong': duo.rtt = Math.max(20, now() - d.ts); break;
      case 'hand': duo.hand = d.yours; renderDuo(); break;
      case 'start': {
        const song = SONGS.find(s => s.id === d.song);
        if (!song) return;
        stopPreview();
        hide('duoOverlay');
        beginGame(song, d.mode, { duo: true, tempo: d.tempo, bg: d.bg });
        break;
      }
      case 'press': {
        if (!game.active || !game.duo) return;
        const n = game.notes[d.i];
        if (n && !n.mine && !n.pressed) { n.pressed = true; checkGroup(); }
        break;
      }
      case 'pause': if (game.active && game.duo) pause(true); break;
      case 'resume': if (game.active && game.duo) resume(true); break;
      case 'quit':
        if (game.active && game.duo) { hideAll(); endGameUI(); toast('La otra mano salió del juego', 2500); }
        break;
      case 'result': game.partnerResult = d; renderDuoResult(); break;
      case 'bye': onDuoClose(); break;
    }
  }

  function renderDuo() {
    const s = duo.status;
    $('duoIdle').hidden = s !== 'idle';
    $('duoWait').hidden = !(s === 'wait' || s === 'joining');
    $('duoOn').hidden = s !== 'on';
    $('duoIntro').hidden = s !== 'idle';
    $('duoCodeShow').textContent = s === 'wait' ? duo.code : '…';
    if (s === 'wait') qrInto($('duoQr'), joinUrl('sala', duo.code)); else $('duoQr').innerHTML = '';
    $('duoWaitTxt').textContent = s === 'wait' ? 'Escaneá el QR con la cámara del otro celular (o escribí el código)' : 'Conectando…';
    $('duoHandTxt').innerHTML = duo.hand === 'right'
      ? 'Este dispositivo toca la <b>👉 mano derecha</b> (melodía).<br>El otro, la mano izquierda.'
      : 'Este dispositivo toca la <b>👈 mano izquierda</b> (acompañamiento).<br>El otro, la mano derecha.';
    if ($('pickerOverlay').classList.contains('show')) renderPicker();
  }
  $('btnDuo').onclick = () => { renderDuo(); show('duoOverlay'); };
  $('duoClose').onclick = () => hide('duoOverlay');
  $('duoCreate').onclick = () => duoCreate();
  $('duoJoin').onclick = () => duoJoin($('duoCode').value);
  $('duoCode').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') duoJoin($('duoCode').value); });
  $('duoCode').addEventListener('keyup', e => e.stopPropagation());
  $('duoCancel').onclick = () => { duoReset(); duo.status = 'idle'; renderDuo(); };
  $('duoSwap').onclick = () => {
    duo.hand = duo.hand === 'right' ? 'left' : 'right';
    duoSend({ t: 'hand', yours: duo.hand === 'right' ? 'left' : 'right' });
    renderDuo();
  };
  $('duoPick').onclick = () => { hide('duoOverlay'); openPicker(); };
  $('duoLeave').onclick = () => { duoSend({ t: 'bye' }); duoReset(); duo.status = 'idle'; renderDuo(); };

  // ================== QR para unirse ==================
  function loadScript(src) {
    return new Promise((ok, ko) => {
      if (document.querySelector(`script[src="${src}"]`)) return ok();
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => ko(new Error('No se pudo cargar ' + src));
      document.head.appendChild(s);
    });
  }
  function joinUrl(param, code) {
    return location.origin + location.pathname + '?' + param + '=' + code + (duo.local ? '&duotest' : '');
  }
  async function qrInto(el, text) {
    try {
      await loadScript('js/vendor/qrcode.js');
      const qr = window.qrcode(0, 'M');
      qr.addData(text); qr.make();
      el.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    } catch { el.textContent = ''; }
  }

  // ================== Modo tele ==================
  // La tele muestra el juego y decide aciertos; cada celular es un teclado que suena por su cuenta.
  const tv = { sound: store.get('tvSound', 'off'), role: null, peer: null, pads: [], code: null, conn: null, connected: false, offset: 0, bestRtt: 1e9, hand: 'right', pingT: null };
  const ctrl = { active: false, lo: 60, hi: 72, holds: new Map(), mode: 'learn' };

  // ---- Lado tele ----
  async function tvStart(tries = 0) {
    duoReset(); duo.status = 'idle';
    tv.role = 'tv'; tv.pads = [];
    tv.code = HUB_CODE && tries < 5 ? HUB_CODE : String(Math.floor(1000 + Math.random() * 9000));
    $('tvExit').textContent = HUB_CODE ? '🏠 Todos los juegos' : 'Salir del modo tele';
    document.body.classList.add('tvmode');
    hide('startOverlay'); hide('rotateOverlay');
    $('tvErr').textContent = '';
    show('tvOverlay'); renderTv();
    if (duo.local) return localHub(tv.code);
    try { await loadPeer(); } catch { $('tvErr').textContent = 'No se pudo cargar la conexión. ¿Hay internet?'; return; }
    try { tv.peer?.destroy(); } catch {}
    const peer = new window.Peer(PEER_PREFIX + 'tv-' + tv.code);
    tv.peer = peer;
    peer.on('connection', c => tvAddConn(c));
    peer.on('error', e => {
      if (e.type === 'unavailable-id') { try { peer.destroy(); } catch {} setTimeout(() => tvStart(tries + 1), HUB_CODE && tries < 5 ? 1200 : 0); }
      else $('tvErr').textContent = 'Error de conexión (' + e.type + ').';
    });
  }
  function tvAddConn(c) {
    const pad = { id: 'p' + Math.random().toString(36).slice(2, 8), conn: c, hand: null };
    c.on('data', d => tvOnMessage(pad, d));
    c.on('close', () => tvRemovePad(pad));
    c.on('error', () => tvRemovePad(pad));
  }
  function tvRemovePad(pad) {
    const i = tv.pads.indexOf(pad);
    if (i < 0) return;
    tv.pads.splice(i, 1);
    toast((pad.hand === 'right' ? '👉 Mano derecha' : '👈 Mano izquierda') + ' se desconectó', 2500);
    if (game.active && game.tv && !game.ended) {
      // Las notas de ese teclado se dan por tocadas para que el juego siga
      for (const n of game.notes) if (n.owner === pad.id) { n.pressed = true; if (n.state === 'pending') n.state = 'hit'; }
      if (game.mode === 'learn') checkGroup();
    }
    renderTv();
  }
  const tvSend = (pad, msg) => { try { pad.conn.send(msg); } catch (e) { console.warn(e); } };
  const tvBroadcast = msg => tv.pads.forEach(p => tvSend(p, msg));
  const tvFx = (id, msg) => { const p = tv.pads.find(p => p.id === id); if (p) tvSend(p, msg); };
  function tvTargets(notes) {
    const by = {};
    for (const n of notes) (by[n.owner] ||= []).push(n.midi);
    for (const pad of tv.pads) {
      const list = by[pad.id] || [];
      const key = list.join(',');
      if (game.padTgt[pad.id] !== key) { game.padTgt[pad.id] = key; tvSend(pad, { t: 'tgt', list }); }
    }
  }
  function tvKey(m, on, color) {
    const el = keyEls[m]; if (!el) return;
    if (on) { el.style.setProperty('--hit', color || noteColor(m)); el.classList.add('down'); }
    else el.classList.remove('down');
  }
  function tvOnMessage(pad, d) {
    if (!d || !d.t) return;
    switch (d.t) {
      case 'hello': {
        if (tv.pads.includes(pad)) return;
        if (tv.pads.length >= 2) { tvSend(pad, { t: 'full' }); return; }
        pad.hand = tv.pads.some(p => p.hand === 'right') ? 'left' : 'right';
        tv.pads.push(pad);
        tvSend(pad, { t: 'welcome', hand: pad.hand, lang: window.PFL.lang });
        chime([hz(72), hz(79), hz(84)], 0.08, 0.1);
        renderTv();
        break;
      }
      case 'ping': tvSend(pad, { t: 'pong', ts: d.ts, tv: now() }); break;
      case 'lang': window.PFL.set(d.lang); break;
      case 'swap':
        if (tv.pads.length === 2) tv.pads.forEach(p => p.hand = p.hand === 'right' ? 'left' : 'right');
        else pad.hand = pad.hand === 'right' ? 'left' : 'right';
        tv.pads.forEach(p => tvSend(p, { t: 'welcome', hand: p.hand }));
        renderTv();
        break;
      case 'start': {
        const song = SONGS.find(s => s.id === d.song) || GUESS_LEVELS.find(g => g.id === d.song);
        if (song) tvBegin(song, d.mode, d.tempo, d.view, d.bg);
        break;
      }
      case 'restart': if (game.song) tvBegin(game.song, game.mode, game.tempo, game.view, game.bg); break;
      case 'on':
        tvKey(d.midi, true);
        if (tv.sound === 'all' && ctx) startVoice(d.midi, 0.6);
        if (game.active && game.tv) gamePress(d.midi, pad.id, d.at);
        break;
      case 'off':
        tvKey(d.midi, false);
        if (tv.sound === 'all' && ctx) stopVoice(d.midi);
        if (game.active && game.tv) gameRelease(d.midi, pad.id, d.at);
        break;
      case 'pause': if (game.active && game.tv) pause(true); break;
      case 'resume': if (game.active && game.tv) resume(true); break;
      case 'lobby': tvLobby(); break;
    }
  }
  function tvBegin(song, mode, tempo, view, bg) {
    if (!tv.pads.length) { toast('Conectá un celular escaneando el QR', 3000); return; }
    hideAll();
    $('tempo').value = tempo || 1;
    beginGame(song, mode, { tv: true, tempo, view, bg });
    for (const pad of tv.pads) {
      let lo, hi;
      if (mode === 'guess') { lo = Math.min(...GUESS_POOLS[song.level]); hi = Math.max(...GUESS_POOLS[song.level]); }
      else {
        const mids = game.notes.filter(n => n.owner === pad.id).map(n => n.midi);
        if (!mids.length) mids.push(60, 72);
        lo = Math.min(...mids); hi = Math.max(...mids);
      }
      tvSend(pad, { t: 'setup', name: song.name, emoji: song.emoji, mode, lo, hi, hand: pad.hand });
    }
  }
  function tvLobby() {
    hideAll();
    if (game.active) endGameUI();
    for (const m of Object.keys(keyEls)) keyEls[m].classList.remove('down');
    tvBroadcast({ t: 'lobby' });
    show('tvOverlay'); renderTv();
  }
  function renderTv() {
    if (tv.role !== 'tv') return;
    $('tvCode').textContent = tv.code || '…';
    qrInto($('tvQr'), joinUrl('tele', tv.code));
    const r = tv.pads.find(p => p.hand === 'right'), l = tv.pads.find(p => p.hand === 'left');
    $('tvPads').innerHTML =
      `<div class="${r ? 'on' : ''}">👉 Mano derecha: ${r ? '✅ conectada' : 'esperando…'}</div>` +
      `<div class="${l ? 'on' : ''}">👈 Mano izquierda: ${l ? '✅ conectada' : 'esperando… (opcional)'}</div>`;
    $('tvSound').textContent = { off: '🔇 Sonido de la tele: apagado', fx: '🔊 Sonido de la tele: festejos y fondo', all: '🔊 Sonido de la tele: todo (también el eco)' }[tv.sound];
    $('tvSound').classList.toggle('on', tv.sound !== 'off');
    $('tvHint').textContent = tv.pads.length ? '¡Listo! Elegí la canción desde el celular 🎵' : 'Escaneá el código con la cámara del celular o tablet';
  }
  // Transporte de prueba entre pestañas (?duotest): la tele hace de centro
  function localHub(code) {
    const ch = new BroadcastChannel('piano-tv-' + code);
    const conns = {};
    ch.onmessage = e => {
      const { from, to, d } = e.data;
      if (to !== 'tv') return;
      if (!conns[from]) {
        const c = { _h: {}, on(ev, f) { this._h[ev] = f; }, send(x) { ch.postMessage({ from: 'tv', to: from, d: x }); }, close() {} };
        conns[from] = c;
        tvAddConn(c);
      }
      if (d.t === 'bye') { conns[from]._h.close?.(); delete conns[from]; return; }
      conns[from]._h.data?.(d);
    };
  }

  // ---- Lado celular (teclado) ----
  async function padJoin(code) {
    code = (code || '').replace(/\D/g, '');
    if (code.length !== 4) return;
    duoReset(); duo.status = 'idle';
    tv.role = 'pad'; tv.code = code; tv.connected = false; tv.bestRtt = 1e9;
    toast('📺 Conectando con la tele…', 2500);
    if (duo.local) return localPad(code);
    try { await loadPeer(); } catch { toast('No se pudo cargar la conexión. ¿Hay internet?', 4000); return; }
    const peer = new window.Peer();
    tv.peer = peer;
    let tries = 0;
    const dial = () => padSetupConn(peer.connect(PEER_PREFIX + 'tv-' + code, { reliable: true }));
    peer.on('open', dial);
    peer.on('error', e => {
      // Desde el índice, la tele puede tardar unos segundos en abrir el juego: reintento.
      if (e.type === 'peer-unavailable' && HUB_CODE && tries++ < 20) { setTimeout(dial, 1500); return; }
      toast(e.type === 'peer-unavailable' ? 'No encontré esa tele. Revisá el código.' : 'Error de conexión (' + e.type + ')', 4000);
    });
  }
  function localPad(code) {
    const ch = new BroadcastChannel('piano-tv-' + code);
    const me = 'pad' + Math.random().toString(36).slice(2, 8);
    const c = { _h: {}, on(ev, f) { this._h[ev] = f; }, send(x) { ch.postMessage({ from: me, to: 'tv', d: x }); }, close() { this.send({ t: 'bye' }); ch.close(); } };
    ch.onmessage = e => { if (e.data.to === me) c._h.data?.(e.data.d); };
    padSetupConn(c);
    c._h.open?.();
  }
  function padSetupConn(c) {
    tv.conn = c;
    c.on('open', () => padSend({ t: 'hello' }));
    c.on('data', padOnMessage);
    c.on('close', padOnClose);
    c.on('error', padOnClose);
  }
  window.PFL.on((l, silent) => { if (silent) return; try { if (tv.pads && tv.pads.length) tvBroadcast({ t: 'lang', lang: l }); else if (tv.conn) padSend({ t: 'lang', lang: l }); } catch (e) {} });
  function padSend(msg) { try { if (tv.conn) tv.conn.send(msg); } catch (e) { console.warn(e); } }
  function padOnClose() {
    if (!tv.connected) return;
    if (HUB_CODE) { toast('🏠 Volviendo a los juegos…', 2000); setTimeout(goHubPad, 1200); }
    tv.connected = false; tv.conn = null;
    clearInterval(tv.pingT);
    toast('📺 Se desconectó la tele', 3000);
    hideAll(); padExitGame();
  }
  function padOnMessage(d) {
    if (!d || !d.t) return;
    switch (d.t) {
      case 'welcome': {
        if (d.lang) window.PFL.set(d.lang, true);
        const first = !tv.connected;
        tv.connected = true; tv.hand = d.hand;
        toast(`📺 Conectado a la tele · ${d.hand === 'right' ? '👉 Mano derecha' : '👈 Mano izquierda'}`, 2500);
        if (first) {
          clearInterval(tv.pingT);
          let n = 0;
          const ping = () => padSend({ t: 'ping', ts: now() });
          ping();
          tv.pingT = setInterval(() => { if (++n < 6 || n % 4 === 0) ping(); }, 500);
          if (!$('startOverlay').classList.contains('show') && !ctrl.active) openPicker();
        } else if ($('pickerOverlay').classList.contains('show')) renderPicker();
        break;
      }
      case 'full': toast('La tele ya tiene 2 teclados conectados', 3500); break;
      case 'home': if (HUB_CODE) goHubPad(); break;
      case 'lang': window.PFL.set(d.lang, true); break;
      case 'pong': {
        const rtt = now() - d.ts;
        if (rtt <= tv.bestRtt * 1.3) { tv.offset = d.tv + rtt / 2 - now(); tv.bestRtt = Math.min(tv.bestRtt, rtt); }
        break;
      }
      case 'setup': padBegin(d); break;
      case 'tgt': setTargets(d.list || [], !!d.wrong); break;
      case 'fx': padFx(d); break;
      case 'hold': ctrl.holds.set(d.midi, { midi: d.midi, pressReal: now(), dur: d.dur, beats: d.beats }); ensureLoop(); break;
      case 'holdEnd': ctrl.holds.delete(d.midi); break;
      case 'score':
        $('hudScore').textContent = '⭐ ' + d.score.toLocaleString('es-AR');
        $('hudCombo').textContent = d.combo >= 2 ? `🔥 ${d.combo}${d.mult > 1 ? ' ×' + d.mult : ''}` : '';
        $('hudProg').style.width = d.prog || '0%';
        break;
      case 'paused': if (ctrl.active) { for (const m of [...held]) noteOff(m); show('pauseOverlay'); } break;
      case 'resumed': hide('pauseOverlay'); break;
      case 'end': padEnd(d); break;
      case 'lobby': if (ctrl.active || $('resultOverlay').classList.contains('show')) { hideAll(); padExitGame(); openPicker(); } break;
    }
  }
  function padBegin(d) {
    stopPreview(); initAudio();
    hideAll();
    for (const m of [...held]) noteOff(m);
    ctrl.active = true; ctrl.lo = d.lo; ctrl.hi = d.hi; ctrl.mode = d.mode; ctrl.holds.clear();
    setTargets([]);
    document.body.classList.add('ingame', 'padmode');
    $('bar').hidden = true; $('mini').hidden = true; $('hud').hidden = false;
    $('hudEmoji').textContent = d.emoji;
    $('hudName').textContent = d.name + (d.hand === 'right' ? ' · 👉' : ' · 👈');
    $('hudFig').innerHTML = ''; $('hudScore').textContent = '⭐ 0'; $('hudCombo').textContent = ''; $('hudProg').style.width = '0%';
    requestAnimationFrame(() => layout(false));
  }
  function padExitGame() {
    if (!ctrl.active) return;
    ctrl.active = false; ctrl.holds.clear();
    setTargets([]);
    document.body.classList.remove('ingame', 'padmode');
    $('bar').hidden = false; $('mini').hidden = false; $('hud').hidden = true;
    for (const m of [...held]) noteOff(m);
    requestAnimationFrame(() => layout(false));
  }
  // Sonidos de acierto y error en el celular
  function sfx(kind) {
    if (!ctx) return;
    if (SFX.sparkle && kind === 'great') return play('sparkle', 0.45);
    if (SFX.popsmall && kind === 'ok') return play('popsmall', 0.5);
    if (SFX.fail && (kind === 'bad' || kind === 'miss')) return play('fail', kind === 'bad' ? 0.35 : 0.22);
    if (kind === 'ok') chime([hz(88), hz(95)], 0.05, 0.07);
    else if (kind === 'great') chime([hz(84), hz(91), hz(96)], 0.045, 0.08);
    else {
      const t = ctx.currentTime;
      const o = ctx.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(kind === 'bad' ? 300 : 240, t);
      o.frequency.exponentialRampToValueAtTime(kind === 'bad' ? 170 : 150, t + 0.25);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g).connect(master); o.start(t); o.stop(t + 0.32);
    }
  }
  function padFx(d) {
    const k = keyScreen(d.midi);
    const theme = state.theme === 'princess' ? 'princess' : 'normal';
    if (d.k === 'perfect' || d.k === 'great' || d.k === 'good') {
      sparkle(k.x, k.top + 30, noteColor(d.midi), d.k === 'perfect' ? 16 : 10, d.k === 'perfect' ? 1.3 : 0.9);
      floatText(JUDGE_TXT[d.k][theme], k.x, k.top + 60, d.k === 'perfect' ? '#ffe066' : d.k === 'great' ? '#9cf6ff' : '#ffffff', 24);
      sfx(d.k === 'perfect' ? 'great' : 'ok');
    } else if (d.k === 'wrong') {
      floatText(d.txt || '¡Ups! Probá otra 💫', k.x, k.top + 60, '#ffb3c6', 20);
      setTargets(game.targets, true);
      sfx('bad');
    } else if (d.k === 'miss') {
      floatText('Ups', k.x, k.top + 60, '#ffb3c6', 18); sfx('miss');
    } else if (d.k === 'short' || d.k === 'long') {
      floatText(d.k === 'short' ? '⚡ ¡Más largo!' : '⏳ ¡Más corto!', k.x, k.top + 60, '#ffd6a5', 22); sfx('bad');
    }
  }
  function drawPadHolds() {
    const r = kb.getBoundingClientRect();
    const fontFam = getComputedStyle(document.body).fontFamily;
    for (const h of [...ctrl.holds.values()]) {
      if (now() - h.pressReal > h.dur * 1.6 + 400) { ctrl.holds.delete(h.midi); continue; }
      drawHoldBar(fctx, h, r.top + 44, fontFam);
    }
  }
  function padEnd(d) {
    ctrl.holds.clear(); setTargets([]);
    const stats = [['🎹', 'Tus puntos', d.mine.toLocaleString('es-AR')], ['🤝', 'Equipo', d.team.toLocaleString('es-AR')]];
    showResults(d.stars, stats, false, d.mine, d.title);
    $('resDuo').hidden = true;
  }

  // ---- Interfaz ----
  $('btnTvMode').onclick = () => tvStart();
  $('tvSound').onclick = () => {
    const order = ['off', 'fx', 'all'];
    tv.sound = order[(order.indexOf(tv.sound) + 1) % 3];
    store.set('tvSound', tv.sound);
    if (tv.sound !== 'off') { initAudio(); chime([hz(72), hz(76), hz(79), hz(84)], 0.08, 0.12); }
    renderTv();
  };
  $('tvFull').onclick = () => fsEl() ? exitFullscreen() : enterFullscreen();
  $('tvExit').onclick = () => {
    if (HUB_CODE) return goHubTv();
    try { tv.peer?.destroy(); } catch {}
    tv.role = null; tv.pads = [];
    document.body.classList.remove('tvmode');
    hide('tvOverlay');
  };

  // ================== Controles generales ==================
  function show(id) { $(id).classList.add('show'); setTimeout(numberize, 30); }
  function hide(id) { $(id).classList.remove('show'); setTimeout(numberize, 30); }
  function hideAll() { ['pickerOverlay', 'pauseOverlay', 'resultOverlay', 'duoOverlay', 'tvOverlay', 'recOverlay'].forEach(hide); fx.style.zIndex = 30; }
  function status(t) { $('status').textContent = t; }
  let toastT;
  function toast(t, ms = 3500) {
    const el = $('toast'); el.textContent = t; el.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), ms);
  }

  function zoom(f) {
    state.whiteW = Math.max(24, Math.min(140, geom.whiteW * f));
    store.set('whiteW', state.whiteW);
    layout(true);
  }
  $('btnZoomIn').onclick = () => zoom(1.2);
  $('btnZoomOut').onclick = () => zoom(1 / 1.2);

  function renderSustain() { $('btnSustain').classList.toggle('on', state.sustain); }
  $('btnSustain').onclick = () => {
    state.sustain = !state.sustain; store.set('sustain', state.sustain);
    if (!state.sustain) releaseSustain();
    renderSustain();
  };

  const LABEL_TXT = ['Notas: no', 'Notas: Do', 'Notas: todas'];
  function renderLabels() { $('btnLabels').textContent = LABEL_TXT[state.labels]; }
  $('btnLabels').onclick = () => {
    state.labels = (state.labels + 1) % 3; store.set('labels', state.labels);
    renderLabels(); layout(true);
  };

  $('vol').value = state.volume;
  $('vol').oninput = e => {
    state.volume = parseFloat(e.target.value); store.set('volume', state.volume);
    if (master) master.gain.setTargetAtTime(state.volume, ctx.currentTime, 0.02);
  };

  function applyTheme() {
    const p = state.theme === 'princess';
    document.body.classList.toggle('princess', p);
    $('btnTheme').textContent = p ? '🌙' : '👑';
    $('btnTheme').title = p ? 'Estilo normal' : 'Estilo princesa';
    $('appTitle').innerHTML = p ? 'Piano mágico <span>✨</span>' : 'PIANO<span>●</span>';
    $('startIcon').textContent = p ? '🦄' : '🎹';
    $('startTitle').textContent = p ? 'Piano mágico' : 'Piano de 88 teclas';
    document.querySelector('meta[name=theme-color]').content = p ? '#ffc2e2' : '#141414';
    drawMini();
    if ($('pickerOverlay').classList.contains('show')) renderPicker();
  }
  $('btnTheme').onclick = () => {
    state.theme = state.theme === 'princess' ? 'normal' : 'princess';
    store.set('theme', state.theme);
    applyTheme();
    if (state.theme === 'princess') { const r = $('btnTheme').getBoundingClientRect(); sparkle(r.left + r.width / 2, r.bottom, '#ff9ad5', 18, 1); }
  };

  // ================== Pantalla completa ==================
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const fsSupported = () => !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  const isStandalone = () => window.matchMedia('(display-mode: fullscreen)').matches
    || window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

  async function enterFullscreen() {
    const de = document.documentElement;
    try {
      if (de.requestFullscreen) await de.requestFullscreen({ navigationUI: 'hide' });
      else if (de.webkitRequestFullscreen) de.webkitRequestFullscreen();
      else { iosHint(); return; }
      try { await screen.orientation?.lock?.('landscape'); } catch {}
    } catch { iosHint(); }
  }
  async function exitFullscreen() {
    try { screen.orientation?.unlock?.(); } catch {}
    if (document.exitFullscreen) await document.exitFullscreen().catch(() => {});
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
  }
  function iosHint() {
    if (!isStandalone()) toast('En iPhone: tocá Compartir → "Agregar a inicio" y abrilo desde ahí para verlo en pantalla completa.', 6000);
  }
  function onFsChange() {
    const on = !!fsEl();
    $('icoFull').style.display = on ? 'none' : '';
    $('icoExit').style.display = on ? '' : 'none';
    $('btnFull').classList.toggle('on', on);
    setTimeout(() => { layout(true); checkOrientation(); }, 120);
  }
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  $('btnFull').onclick = () => fsEl() ? exitFullscreen() : enterFullscreen();
  if (isStandalone()) $('btnFull').style.display = 'none';

  // ================== Inicio / orientación ==================
  function start(full) {
    initAudio();
    hide('startOverlay');
    if (full && fsSupported()) enterFullscreen(); else if (full) iosHint();
    checkOrientation();
    if ((tv.role === 'pad' && tv.connected) || duo.connected) openPicker();
  }
  $('btnStart').onclick = () => start(false);
  $('btnStartFull').onclick = () => start(true);
  if (!fsSupported() || isStandalone()) $('btnStartFull').style.display = 'none';

  function checkOrientation() {
    const portrait = window.innerHeight > window.innerWidth && window.innerWidth < 700;
    const show_ = portrait && !state.rotateDismissed && !$('startOverlay').classList.contains('show');
    $('rotateOverlay').classList.toggle('show', show_);
  }
  $('btnRotateDismiss').onclick = () => { state.rotateDismissed = true; checkOrientation(); };

  let resizeT;
  const onResize = () => { clearTimeout(resizeT); resizeT = setTimeout(() => { sizeFx(); layout(true); checkOrientation(); }, 80); };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  new ResizeObserver(onResize).observe(stage);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      for (const m of [...held]) noteOff(m); pointers.clear(); releaseSustain(); stopPreview();
      if (game.active && !game.ended && !game.duo) pause();
    }
  });
  document.addEventListener('contextmenu', e => e.preventDefault());

  // ================== Teclado de computadora ==================
  const KEYMAP = { a:0, w:1, s:2, e:3, d:4, f:5, t:6, g:7, y:8, h:9, u:10, j:11, k:12, o:13, l:14, p:15, 'ñ':16, ';':16 };
  let kbOct = 4;
  const kbDown = new Map();
  window.addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'escape' && game.active) { game.paused ? resume() : pause(); return; }
    if (k === ' ') { e.preventDefault(); if (!state.sustain) { state.sustain = true; renderSustain(); } return; }
    if (k === 'z') { kbOct = Math.max(0, kbOct - 1); toast('Octava ' + kbOct, 1200); return; }
    if (k === 'x') { kbOct = Math.min(7, kbOct + 1); toast('Octava ' + kbOct, 1200); return; }
    if (!(k in KEYMAP)) return;
    const m = (kbOct + 1) * 12 + KEYMAP[k];
    if (m < FIRST || m > LAST) return;
    if ($('startOverlay').classList.contains('show')) start(false);
    kbDown.set(k, m); noteOn(m);
    if (!game.active) {
      const x = keyLeft(m);
      if (x < state.scroll || x > state.scroll + geom.viewW - geom.whiteW) { setScroll(x - geom.viewW / 2); saveScroll(); }
    }
  });
  window.addEventListener('keyup', e => {
    const k = e.key.toLowerCase();
    if (k === ' ') { state.sustain = store.get('sustain', false); if (!state.sustain) releaseSustain(); renderSustain(); return; }
    if (kbDown.has(k)) { noteOff(kbDown.get(k)); kbDown.delete(k); }
  });

  // ================== Arranque ==================
  buildKeys();
  applyTheme();
  sizeFx();
  layout(false);
  renderSustain();
  renderLabels();
  show('startOverlay');
  {
    const qs = new URLSearchParams(location.search);
    const sala = qs.get('sala'), tele = qs.get('tele');
    if (qs.has('tv')) tvStart();
    else if (tele) { padJoin(tele); $('startHint').textContent = '📺 Conectando con la tele…'; }
    else if (sala) { duoJoin(sala); $('startHint').textContent = '📱📱 Conectando a la sala…'; }
    if (sala || tele) history.replaceState(null, '', location.pathname + (duo.local ? '?duotest' : ''));
  }

  // Ganchos para pruebas automáticas
  window.__piano = { game, noteOn, noteOff, gameTime, SONGS, startGame, keyScreen, duo, tv, ctrl, players, rec };

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
