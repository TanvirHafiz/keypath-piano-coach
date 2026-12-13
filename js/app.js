/* KeyPath: the practice screen. Runs a drill, judges every note, asks the coach what comes next. */
(function () {
  const KP = window.KP;
  const $ = (id) => document.getElementById(id);
  const LS = { prog: 'keypath.progress.v1', songs: 'keypath.songs.v1', settings: 'keypath.settings.v1' };
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  const S = {
    settings: Object.assign({ low: 36, high: 99, zoom: false, pc: true, mic: false, micLat: 60, sound: true, click: true, names: true, auto: true, volume: 0.5, songId: null },
      load(LS.settings, {})),
    prog: load(LS.prog, {}),
    imported: load(LS.songs, []),
    songs: [], song: null, unit: null, run: null, running: false,
    held: new Map(), flash: new Map(), lastResult: null, autoTimer: 0, calibrate: 0
  };

  /* ---------- songs ---------- */
  function prepare(song) {
    song.phrases = KP.splitPhrases(song.notes);
    song.rating = KP.rateSong(song);
    return song;
  }
  function buildSongList() {
    S.songs = [...KP.BUILTIN_SONGS, ...S.imported].map(prepare).sort((a, b) => a.rating - b.rating);
  }
  function progFor(song) {
    let p = S.prog[song.id];
    if (!p || p.phrases.length !== song.phrases.length) p = S.prog[song.id] = KP.coach.newProgress(song);
    return p;
  }
  function saveAll() { save(LS.prog, S.prog); save(LS.settings, S.settings); }

  function selectSong(id) {
    const song = S.songs.find((s) => s.id === id) || S.songs[0];
    stopRun();
    S.song = song;
    S.settings.songId = song.id;
    progFor(song);
    saveAll();
    $('songTitle').textContent = song.title + '  ·  difficulty ' + song.rating + ' of 10';
    nextUnit();
    renderSide();
  }

  function nextUnit() {
    S.unit = KP.coach.nextUnit(S.song, progFor(S.song));
    $('unitLabel').textContent = S.unit.label;
    renderSide();
  }

  /* ---------- a run ---------- */
  function makeRun(unit, demo) {
    const song = S.song;
    const tempo = unit.mode === 'wait' || demo ? (demo ? Math.min(1, Math.max(0.8, unit.tempo)) : 0.75) : unit.tempo;
    const spb = 60 / (song.bpm * tempo);
    const base = song.notes[unit.first].start;
    const notes = [];
    for (let i = unit.first; i <= unit.last; i++) {
      const n = song.notes[i];
      notes.push({ idx: i, pitch: n.pitch, time: (n.start - base) * spb, dur: n.dur * spb, state: 'pending', firstTry: true, hit: false, err: null, played: false });
    }
    const gaps = notes.slice(1).map((n, i) => n.time - notes[i].time).filter((g) => g > 0);
    const minGap = gaps.length ? Math.min(...gaps) : 0.5;
    const beats = unit.mode === 'tempo' && !demo ? 4 : 2;
    return {
      unit, demo, mode: demo ? 'demo' : unit.mode, spb, notes,
      win: Math.max(0.1, Math.min(0.22, minGap * 0.45)),
      lead: beats * spb, t: -beats * spb, cursor: 0, lastBeat: -beats - 1,
      end: notes[notes.length - 1].time + notes[notes.length - 1].dur, finishAt: null, startedAt: performance.now()
    };
  }

  function startRun(demo) {
    if (!S.song) return;
    KP.audio.unlock();
    clearTimeout(S.autoTimer);
    hideOverlay();
    if (S.unit.demo && !demo) demo = true;
    S.run = makeRun(S.unit, demo);
    S.running = true;
    $('btnStart').textContent = 'Pause';
    $('coachMsg').className = 'msg';
    if (demo) $('coachMsg').textContent = 'Listen first and watch the keys light up.';
    else if (S.run.mode === 'wait') $('coachMsg').textContent = 'Play each glowing key. The music waits for you.';
    else $('coachMsg').textContent = 'Play in time as the notes reach the line.';
  }

  function stopRun() {
    S.running = false;
    S.run = null;
    KP.audio.allOff();
    $('btnStart').textContent = 'Start';
  }

  function togglePause() {
    if (!S.run) { startRun(false); return; }
    S.running = !S.running;
    $('btnStart').textContent = S.running ? 'Pause' : 'Resume';
    if (!S.running) KP.audio.allOff();
  }

  function onNote(pitch, vel, source, evTime) {
    if (S.calibrate) { calibrateNote(pitch); return; }
    if (S.settings.sound && source !== 'mic') KP.audio.noteOn(pitch, vel);
    S.held.set(pitch, 'press');
    if (pitch < S.settings.low || pitch > S.settings.high) {
      S.settings.low = Math.min(S.settings.low, pitch);
      S.settings.high = Math.max(S.settings.high, pitch);
      saveAll();
    }
    const r = S.run;
    if (!r || !S.running || r.demo || r.finishAt != null) {
      // A key press while the result shows moves on to the next drill (hands stay on the piano).
      if (!S.overlayHidden && S.lastResult && source === 'midi' && performance.now() - S.lastResult.at > 1200) goNext();
      return;
    }
    const tPress = r.t + (evTime - S.clockPerf) / 1000;
    if (r.mode === 'wait') {
      const target = r.notes[r.cursor];
      if (!target) return;
      if (pitch === target.pitch) {
        target.state = 'hit'; target.hit = true;
        S.flash.set(pitch, { ok: true, until: performance.now() + 250 });
        r.cursor++;
        if (r.t < target.time) r.t = target.time;
      } else {
        target.firstTry = false;
        S.flash.set(pitch, { ok: false, until: performance.now() + 350 });
      }
      return;
    }
    // Timed run: match the press to the nearest pending note inside the timing window.
    let best = null, bestD = 1e9, near = null, nearD = 1e9;
    for (const n of r.notes) {
      if (n.state !== 'pending') continue;
      const d = Math.abs(n.time - tPress);
      if (d > r.win) continue;
      if (n.pitch === pitch && d < bestD) { best = n; bestD = d; }
      if (d < nearD) { near = n; nearD = d; }
    }
    if (best) {
      best.state = 'hit'; best.hit = true; best.err = (tPress - best.time) * 1000;
      S.flash.set(pitch, { ok: true, until: performance.now() + 250 });
    } else {
      if (near) near.firstTry = false;
      S.flash.set(pitch, { ok: false, until: performance.now() + 350 });
    }
  }
  function onNoteOff(pitch, source) {
    S.held.delete(pitch);
    if (source !== 'mic') KP.audio.noteOff(pitch);
  }

  function tick(now, dt) {
    const r = S.run;
    if (!r || !S.running) return;
    const before = r.t;
    r.t += dt;
    if (r.mode === 'wait') {
      const target = r.notes[r.cursor];
      if (target && r.t > target.time) r.t = target.time;
      if (!target && r.finishAt == null) r.finishAt = now + 500;
    } else if (r.mode === 'demo') {
      for (const n of r.notes) {
        if (!n.played && r.t >= n.time) { n.played = true; n.state = 'hit'; KP.audio.noteOn(n.pitch, 80); S.held.set(n.pitch, 'demo'); }
        if (n.played && !n.off && r.t >= n.time + n.dur * 0.9) { n.off = true; KP.audio.noteOff(n.pitch); S.held.delete(n.pitch); }
      }
      if (r.t > r.end + 0.3 && r.finishAt == null) r.finishAt = now;
    } else {
      for (const n of r.notes) {
        if (n.state === 'pending' && r.t > n.time + r.win) { n.state = 'miss'; n.firstTry = false; }
      }
      if (r.t > r.end + 0.25 && r.notes.every((n) => n.state !== 'pending') && r.finishAt == null) r.finishAt = now;
    }
    // Metronome: clicks on each beat in the count-in and in timed runs.
    const beat = Math.floor(r.t / r.spb + 1e-6);
    if (beat !== r.lastBeat && r.t > before - 1e-9) {
      r.lastBeat = beat;
      const inCount = r.t < 0;
      if ((inCount && r.mode !== 'wait') || (S.settings.click && r.mode === 'tempo' && r.t <= r.end)) KP.audio.click(beat % 4 === 0);
    }
    if (r.finishAt != null && now >= r.finishAt) finishRun();
  }

  function finishRun() {
    const r = S.run;
    S.running = false;
    S.run = null;
    $('btnStart').textContent = 'Start';
    KP.audio.allOff();
    S.held.clear();
    const prog = progFor(S.song);
    prog.practiceMs += performance.now() - r.startedAt;
    if (r.demo) {
      prog.phrases[S.unit.phrase] && (prog.phrases[S.unit.phrase].listened = true);
      S.unit.demo = false;
      saveAll();
      startRun(false);
      return;
    }
    const res = KP.coach.evaluate(S.song, prog, S.unit, { notes: r.notes.map((n) => ({ idx: n.idx, firstTry: n.firstTry, hit: n.hit, err: n.err })) });
    saveAll();
    S.lastResult = Object.assign(res, { at: performance.now(), unit: S.unit, snapshot: r });
    const doneUnit = S.unit;
    nextUnit();
    showResult(res, doneUnit);
  }

  function showResult(res, doneUnit) {
    $('resScore').textContent = Math.round(res.acc * 100) + '%';
    $('resScore').style.color = res.pass ? 'var(--good)' : res.acc >= 0.7 ? 'var(--accent)' : 'var(--bad)';
    $('resMsg').textContent = res.msg;
    $('coachMsg').textContent = res.msg;
    $('coachMsg').className = 'msg ' + res.mood;
    const timing = doneUnit.mode === 'tempo' && res.meanAbs ? '  ·  timing off by ' + Math.round(res.meanAbs) + ' ms on average' : '';
    $('resNext').textContent = 'Next: ' + S.unit.label + timing;
    $('overlay').classList.remove('hidden');
    S.overlayHidden = false;
    clearTimeout(S.autoTimer);
    if (S.settings.auto) S.autoTimer = setTimeout(goNext, res.mood === 'win' ? 6000 : 3000);
    renderSide();
  }
  function hideOverlay() { $('overlay').classList.add('hidden'); S.overlayHidden = true; }
  function goNext() { clearTimeout(S.autoTimer); hideOverlay(); startRun(false); }
  function retry() {
    clearTimeout(S.autoTimer);
    if (S.lastResult && !S.overlayHidden) S.unit = S.lastResult.unit;
    hideOverlay();
    startRun(false);
  }

  /* ---------- drawing ---------- */
  const roll = $('roll'), piano = $('piano');
  const rc = roll.getContext('2d'), pc = piano.getContext('2d');
  let layout = null;

  function viewRange() {
    let lo = S.settings.low, hi = S.settings.high;
    if (S.settings.zoom && S.song) {
      const ps = S.song.notes.map((n) => n.pitch);
      lo = Math.max(lo, Math.min(...ps) - 5);
      hi = Math.min(hi, Math.max(...ps) + 5);
    }
    while (KP.isBlack(lo)) lo--;
    while (KP.isBlack(hi)) hi++;
    return [lo, hi];
  }

  function computeLayout(w) {
    const [lo, hi] = viewRange();
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!KP.isBlack(m)) whites.push(m);
    const ww = w / whites.length;
    const keys = {};
    whites.forEach((m, i) => (keys[m] = { x: i * ww, w: ww, black: false }));
    for (let m = lo; m <= hi; m++) if (KP.isBlack(m)) keys[m] = { x: keys[m - 1].x + ww - ww * 0.3, w: ww * 0.6, black: true };
    return { lo, hi, ww, keys, w };
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    for (const c of [roll, piano]) {
      const r = c.getBoundingClientRect();
      c.width = Math.max(1, r.width * dpr); c.height = Math.max(1, r.height * dpr);
      c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    layout = computeLayout(piano.getBoundingClientRect().width);
  }

  function targetPitch() {
    const r = S.run;
    if (!r) return null;
    if (r.mode === 'wait') return r.notes[r.cursor] ? r.notes[r.cursor].pitch : null;
    const n = r.notes.find((x) => x.state === 'pending' && x.time - r.t < 0.6);
    return n ? n.pitch : null;
  }

  function drawRoll() {
    const W = roll.clientWidth, H = roll.clientHeight;
    rc.clearRect(0, 0, W, H);
    const g = rc.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0c0e14'); g.addColorStop(1, '#141826');
    rc.fillStyle = g; rc.fillRect(0, 0, W, H);
    if (!layout) return;
    // Lanes for black keys and octave lines.
    for (let m = layout.lo; m <= layout.hi; m++) {
      const k = layout.keys[m];
      if (k.black) { rc.fillStyle = 'rgba(255,255,255,0.02)'; rc.fillRect(k.x, 0, k.w, H); }
      if (m % 12 === 0) { rc.fillStyle = 'rgba(255,255,255,0.06)'; rc.fillRect(k.x, 0, 1, H); }
    }
    const hitY = H - 2;
    const r = S.run;
    const pps = Math.max(110, H / 3.2);
    if (r) {
      const tgt = r.mode === 'wait' ? r.notes[r.cursor] : null;
      for (const n of r.notes) {
        const k = layout.keys[n.pitch];
        if (!k) continue;
        const yBottom = hitY - (n.time - r.t) * pps;
        const h = Math.max(10, n.dur * pps - 3);
        const yTop = yBottom - h;
        if (yBottom < -20 || yTop > H + 400) continue;
        let col = k.black ? '#2f8f8f' : '#46c2c2';
        if (r.mode === 'demo') col = n.played ? '#6aa8ff' : '#3c5f99';
        if (n.state === 'hit') col = n.firstTry ? '#5fd39a' : '#c9a44a';
        if (n.state === 'miss') col = '#ff6b6b';
        if (n === tgt) col = '#f2b544';
        const x = k.x + 1.5, w = k.w - 3;
        rc.fillStyle = col;
        roundRect(rc, x, yTop, w, h, Math.min(6, w / 3));
        rc.fill();
        if (n === tgt) { rc.shadowColor = '#f2b544'; rc.shadowBlur = 18; rc.fill(); rc.shadowBlur = 0; }
        if (S.settings.names && w > 14 && h > 16) {
          rc.fillStyle = '#0b0d12';
          rc.font = '600 ' + Math.min(12, w * 0.42) + 'px Segoe UI, system-ui';
          rc.textAlign = 'center';
          rc.fillText(KP.pitchClass(n.pitch), x + w / 2, yBottom - 6);
        }
      }
      // Count-in.
      if (r.t < 0 && r.mode !== 'wait') {
        const left = Math.ceil(-r.t / r.spb);
        rc.fillStyle = 'rgba(242,181,68,0.9)';
        rc.font = '700 72px Segoe UI, system-ui';
        rc.textAlign = 'center';
        rc.fillText(String(left), W / 2, H * 0.45);
      }
      // Label and progress through the drill.
      rc.fillStyle = 'rgba(232,230,225,0.75)';
      rc.font = '600 13px Segoe UI, system-ui';
      rc.textAlign = 'left';
      const label = r.demo ? 'Listen' : r.mode === 'wait' ? 'Wait mode' : Math.round(r.unit.tempo * 100) + '% speed';
      rc.fillText(label + '  ·  ' + S.unit.label, 14, 22);
      const done = r.notes.filter((n) => n.state !== 'pending').length;
      rc.fillStyle = 'rgba(255,255,255,0.08)'; rc.fillRect(14, 30, 200, 4);
      rc.fillStyle = '#f2b544'; rc.fillRect(14, 30, 200 * done / r.notes.length, 4);
    } else if (S.song) {
      rc.fillStyle = 'rgba(232,230,225,0.8)';
      rc.textAlign = 'center';
      rc.font = '600 20px Segoe UI, system-ui';
      rc.fillText(S.unit ? S.unit.label : '', W / 2, H * 0.42);
      rc.font = '14px Segoe UI, system-ui';
      rc.fillStyle = 'rgba(154,160,178,1)';
      rc.fillText('Press Start, the Space bar, or any key on your piano to begin.', W / 2, H * 0.42 + 28);
    }
    // Hit line.
    rc.fillStyle = 'rgba(242,181,68,0.55)';
    rc.fillRect(0, hitY - 1, W, 2);
  }

  function drawPiano() {
    const W = piano.clientWidth, H = piano.clientHeight;
    pc.clearRect(0, 0, W, H);
    if (!layout) return;
    const now = performance.now();
    const tgt = targetPitch();
    const keyColor = (m, black) => {
      const f = S.flash.get(m);
      if (f && f.until > now) return f.ok ? '#5fd39a' : '#ff6b6b';
      const h = S.held.get(m);
      if (h === 'demo') return '#6aa8ff';
      if (h) return black ? '#3a6fc2' : '#9cc2ff';
      if (m === tgt) return '#f2b544';
      return black ? '#15171d' : '#f4f1ea';
    };
    const bh = H * 0.62;
    for (let m = layout.lo; m <= layout.hi; m++) {
      const k = layout.keys[m];
      if (k.black) continue;
      pc.fillStyle = keyColor(m, false);
      pc.fillRect(k.x + 0.5, 0, k.w - 1, H - 2);
      if (m % 12 === 0 || m === tgt) {
        pc.fillStyle = m === tgt ? '#5a3d05' : '#8a8578';
        pc.font = (m === tgt ? '700 ' : '') + Math.min(12, k.w * 0.45) + 'px Segoe UI, system-ui';
        pc.textAlign = 'center';
        pc.fillText(KP.noteName(m), k.x + k.w / 2, H - 10);
      }
      if (S.settings.pc && !S.settings.zoom && k.w > 18) {
        const key = KP.input.pcKeyFor(m);
        if (key) { pc.fillStyle = '#b8b2a4'; pc.font = '10px Segoe UI'; pc.fillText(key, k.x + k.w / 2, H - 26); }
      }
    }
    for (let m = layout.lo; m <= layout.hi; m++) {
      const k = layout.keys[m];
      if (!k.black) continue;
      pc.fillStyle = keyColor(m, true);
      roundRect(pc, k.x, 0, k.w, bh, 3);
      pc.fill();
      if (m === tgt) {
        pc.fillStyle = '#5a3d05'; pc.font = '700 ' + Math.min(11, k.w * 0.6) + 'px Segoe UI'; pc.textAlign = 'center';
        pc.fillText(KP.pitchClass(m), k.x + k.w / 2, bh - 8);
      }
    }
    pc.fillStyle = 'rgba(242,181,68,0.5)'; pc.fillRect(0, 0, W, 2);
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    S.clockPerf = now;
    tick(now, dt);
    drawRoll();
    drawPiano();
    requestAnimationFrame(frame);
  }

  /* ---------- side panel ---------- */
  function fmtMin(ms) { const m = Math.round(ms / 60000); return m < 60 ? m + ' min' : (m / 60).toFixed(1) + ' h'; }
  function renderSide() {
    const sug = KP.coach.suggest(S.songs, S.prog);
    $('suggest').textContent = sug.reason;
    const list = $('songList');
    list.innerHTML = '';
    for (const s of S.songs) {
      const p = S.prog[s.id];
      const pctDone = KP.coach.progressPercent(s, p);
      const li = document.createElement('li');
      if (S.song && s.id === S.song.id) li.className = 'sel';
      const due = p && p.mastered && p.nextReview <= Date.now();
      li.innerHTML = '<span class="t"></span><span class="tag"></span><span class="meta"><span>' + s.rating + '/10</span><span class="bar"><i style="width:' + pctDone + '%"></i></span><span>' + pctDone + '%</span></span>';
      li.querySelector('.t').textContent = s.title;
      li.querySelector('.tag').textContent = due ? 'review' : p && p.mastered ? 'learned' : sug.song && sug.song.id === s.id ? 'suggested' : '';
      li.onclick = () => selectSong(s.id);
      list.appendChild(li);
    }
    if (!S.song) return;
    const p = progFor(S.song);
    $('songBar').style.width = KP.coach.progressPercent(S.song, p) + '%';
    const map = $('phraseMap');
    map.innerHTML = '';
    S.song.phrases.forEach(([a, b], i) => {
      const x = p.phrases[i];
      const c = document.createElement('button');
      c.className = 'chip' + (x.level >= 4 ? ' done' : '') + (S.unit && S.unit.phrase === i ? ' now' : '');
      c.title = 'Phrase ' + (i + 1) + ': ' + S.song.notes.slice(a, b + 1).map((n) => KP.pitchClass(n.pitch)).join(' ') + '\n' + ['New', 'Wait mode passed', '60% passed', '80% passed', 'Learned'][Math.min(4, x.level)];
      c.innerHTML = '<div class="fill" style="width:' + Math.min(100, x.level * 25) + '%"></div><span>' + (i + 1) + '</span>';
      c.onclick = () => { p.focus = i; p.spot = null; saveAll(); stopRun(); hideOverlay(); nextUnit(); };
      map.appendChild(c);
    });
    const hist = p.history.slice(-24);
    const acc = hist.length ? Math.round(hist.slice(-10).reduce((s, h) => s + h.acc, 0) / Math.min(10, hist.length)) : 0;
    $('stats').innerHTML =
      '<span>Practice on this song</span><b>' + fmtMin(p.practiceMs) + '</b>' +
      '<span>Recent accuracy</span><b>' + (hist.length ? acc + '%' : 'no runs yet') + '</b>' +
      '<span>Drills played</span><b>' + p.history.length + '</b>' +
      '<span>Status</span><b>' + (p.mastered ? 'Learned' : 'Learning') + '</b>' +
      '<div class="spark">' + hist.map((h) => '<i style="height:' + Math.max(4, h.acc) + '%" title="' + h.acc + '%"></i>').join('') + '</div>';
  }

  /* ---------- settings, range, import ---------- */
  function rangeText() {
    const n = S.settings.high - S.settings.low + 1;
    $('rangeText').textContent = 'Shown: ' + KP.noteName(S.settings.low) + ' to ' + KP.noteName(S.settings.high) + ' (' + n + ' keys). Notes you play outside it widen it.';
  }
  function calibrateNote(pitch) {
    if (S.calibrate === 1) { S.calLow = pitch; S.calibrate = 2; toast('Now press your highest key.'); return; }
    const lo = Math.min(S.calLow, pitch), hi = Math.max(S.calLow, pitch);
    S.settings.low = lo; S.settings.high = hi; S.calibrate = 0;
    saveAll(); resize(); rangeText();
    toast('Keyboard set to ' + KP.noteName(lo) + ' to ' + KP.noteName(hi) + ', ' + (hi - lo + 1) + ' keys.');
    $('btnRange').textContent = 'Set range: press lowest key, then highest';
  }
  let toastTimer = 0;
  function toast(t) {
    const el = $('toast');
    el.textContent = t; el.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
  }

  function bindSettings() {
    const st = S.settings;
    const bindCheck = (id, key, after) => { const el = $(id); el.checked = !!st[key]; el.onchange = () => { st[key] = el.checked; saveAll(); after && after(); }; };
    bindCheck('optZoom', 'zoom', resize);
    bindCheck('optPc', 'pc', () => (KP.input.pcEnabled = st.pc));
    bindCheck('optMic', 'mic', async () => { if (st.mic) { if (!(await KP.input.startMic())) { st.mic = false; $('optMic').checked = false; } } else KP.input.stopMic(); });
    bindCheck('optSound', 'sound', () => (KP.audio.enabled = st.sound));
    bindCheck('optClick', 'click');
    bindCheck('optNames', 'names');
    bindCheck('optAuto', 'auto');
    const lat = $('optMicLat'); lat.value = st.micLat; $('micLatVal').textContent = st.micLat;
    lat.oninput = () => { st.micLat = +lat.value; KP.input.micLatencyMs = st.micLat; $('micLatVal').textContent = st.micLat; saveAll(); };
    const vol = $('optVol'); vol.value = st.volume;
    vol.oninput = () => { st.volume = +vol.value; KP.audio.volume = st.volume; saveAll(); };
    KP.input.pcEnabled = st.pc; KP.audio.enabled = st.sound; KP.audio.volume = st.volume; KP.input.micLatencyMs = st.micLat;
    $('btnSettings').onclick = () => { rangeText(); $('dlgSettings').showModal(); };
    $('btnRange').onclick = () => { S.calibrate = 1; $('btnRange').textContent = 'Press your lowest key now'; toast('Press the lowest key on your keyboard.'); };
    $('btnExport').onclick = () => {
      const blob = new Blob([JSON.stringify({ app: 'KeyPath', version: 1, progress: S.prog, songs: S.imported, settings: S.settings }, null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'keypath-progress.json'; a.click();
    };
    $('btnImportProg').onclick = () => $('fileProg').click();
    $('fileProg').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        if (data.app !== 'KeyPath') throw new Error('not a KeyPath file');
        S.prog = data.progress || {}; S.imported = data.songs || [];
        save(LS.songs, S.imported); saveAll(); buildSongList(); selectSong(S.settings.songId);
        toast('Progress loaded.');
      } catch (err) { toast('That file could not be read as KeyPath progress.'); }
      e.target.value = '';
    };
    $('btnResetSong').onclick = () => {
      if (!S.song || !confirm('Start ' + S.song.title + ' again from the first phrase?')) return;
      delete S.prog[S.song.id]; saveAll(); selectSong(S.song.id);
    };
  }

  let pendingMidi = null;
  function bindImport() {
    $('btnImport').onclick = () => $('fileMidi').click();
    $('fileMidi').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const data = KP.parseMidiFile(await f.arrayBuffer());
        const tracks = data.tracks.filter((t) => !t.drums);
        if (!tracks.length) throw new Error('No notes found in this file.');
        pendingMidi = { data, tracks };
        const sel = $('impTrack');
        sel.innerHTML = '';
        tracks.forEach((t, i) => {
          const ps = t.notes.map((n) => n.pitch);
          const o = document.createElement('option');
          o.value = i;
          o.textContent = t.name + ': ' + t.notes.length + ' notes, ' + KP.noteName(Math.min(...ps)) + ' to ' + KP.noteName(Math.max(...ps));
          sel.appendChild(o);
        });
        // Suggest the track with the highest average pitch, usually the tune.
        let bestI = 0, bestAvg = -1;
        tracks.forEach((t, i) => { const avg = t.notes.reduce((s, n) => s + n.pitch, 0) / t.notes.length; if (avg > bestAvg && t.notes.length >= 8) { bestAvg = avg; bestI = i; } });
        sel.value = bestI;
        $('impTitle').value = f.name.replace(/\.midi?$/i, '').replace(/[_-]+/g, ' ');
        $('impBpm').value = data.bpm;
        const info = () => { const m = KP.melodyFromTrack(tracks[+sel.value].notes); $('impInfo').textContent = 'The melody line has ' + m.length + ' notes.' + (m.length > 300 ? ' That is long, so consider a shorter file or section.' : ''); };
        sel.onchange = info; info();
        $('dlgImport').showModal();
      } catch (err) { toast(err.message || 'That MIDI file could not be read.'); }
      e.target.value = '';
    };
    $('dlgImport').addEventListener('close', () => {
      if ($('dlgImport').returnValue !== 'ok' || !pendingMidi) return;
      const t = pendingMidi.tracks[+$('impTrack').value];
      const notes = KP.melodyFromTrack(t.notes);
      if (notes.length < 4) { toast('That track has too few notes to learn.'); return; }
      const song = { id: 'imp-' + Date.now().toString(36), title: $('impTitle').value.trim() || 'Imported song', bpm: Math.max(30, Math.min(240, +$('impBpm').value || pendingMidi.data.bpm)), notes };
      S.imported.push(song);
      save(LS.songs, S.imported);
      buildSongList();
      selectSong(song.id);
      toast(song.title + ' added with ' + notes.length + ' notes.');
      pendingMidi = null;
    });
  }

  /* ---------- start up ---------- */
  function init() {
    buildSongList();
    bindSettings();
    bindImport();
    $('btnStart').onclick = () => { KP.audio.unlock(); togglePause(); };
    $('btnListen').onclick = () => { if (!S.song) return; stopRun(); startRun(true); };
    $('btnRetry').onclick = retry;
    $('resAgain').onclick = retry;
    $('resGo').onclick = goNext;
    window.addEventListener('keydown', (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (document.querySelector('dialog[open]')) return;
      if (e.code === 'Space') { e.preventDefault(); KP.audio.unlock(); if (!S.overlayHidden && S.lastResult) goNext(); else togglePause(); }
      if (e.code === 'KeyR') retry();
      if (e.code === 'KeyQ') { stopRun(); startRun(true); }
      if (e.code === 'Enter' && !S.overlayHidden) goNext();
    });
    KP.input.on('note', (p, v, src, t) => {
      KP.audio.unlock();
      // Any piano key starts the drill when nothing is running.
      if (!S.run && S.overlayHidden !== false && !S.calibrate && src === 'midi' && S.song) { if (S.settings.sound) KP.audio.noteOn(p, v); startRun(false); return; }
      onNote(p, v, src, t);
    });
    KP.input.on('noteoff', onNoteOff);
    KP.input.on('devices', (d) => {
      const pill = $('pillMidi');
      pill.textContent = d.length ? 'MIDI: ' + d.join(', ') : 'MIDI: no keyboard found';
      pill.classList.toggle('on', d.length > 0);
    });
    KP.input.on('status', (kind, text) => { if (kind === 'midi') { $('pillMidi').textContent = 'MIDI: off'; } toast(text); });
    KP.input.startMidi();
    if (S.settings.mic) KP.input.startMic();
    S.overlayHidden = true;
    window.addEventListener('resize', resize);
    resize();
    const first = S.settings.songId || (KP.coach.suggest(S.songs, S.prog).song || S.songs[0]).id;
    selectSong(first);
    requestAnimationFrame(frame);
    window.KeyPathState = S; // handy for debugging in the console
  }
  init();
})();
