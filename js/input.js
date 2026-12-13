/* KeyPath: every way of playing into the app (MIDI keyboard, PC keys, microphone, on-screen piano)
   ends up as one 'note' event with a pitch and a time from performance.now(). */
(function () {
  const KP = (window.KP = window.KP || {});
  const listeners = { note: [], noteoff: [], devices: [], status: [] };
  const emit = (ev, ...a) => listeners[ev].forEach((f) => f(...a));

  const input = (KP.input = {
    on(ev, f) { listeners[ev].push(f); },
    emitNote(pitch, vel, source, time) { emit('note', pitch, vel, source, time ?? performance.now()); },
    emitOff(pitch, source) { emit('noteoff', pitch, source); },
    midiDevices: [],
    midiOk: false,
    pcOctave: 4,
    micOn: false,
    micLatencyMs: 60
  });

  /* ---- MIDI keyboard ---- */
  input.startMidi = async function () {
    if (!navigator.requestMIDIAccess) {
      emit('status', 'midi', 'This browser has no Web MIDI. Use Chrome or Edge.');
      return false;
    }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      const attach = () => {
        input.midiDevices = [];
        access.inputs.forEach((inp) => {
          input.midiDevices.push(inp.name);
          inp.onmidimessage = (e) => {
            const [st, a, b] = e.data;
            const kind = st & 0xf0;
            if (kind === 0x90 && b > 0) input.emitNote(a, b, 'midi', e.timeStamp || performance.now());
            else if (kind === 0x80 || (kind === 0x90 && b === 0)) input.emitOff(a, 'midi');
          };
        });
        emit('devices', input.midiDevices);
      };
      attach();
      access.onstatechange = attach;
      input.midiOk = true;
      return true;
    } catch (err) {
      emit('status', 'midi', 'MIDI access was blocked. Allow it in the address bar, or open the app with start.bat.');
      return false;
    }
  };

  /* ---- PC keyboard: A W S E D F T G Y H U J K O L P ; = C to E, Z and X shift octave ---- */
  const PC_KEYS = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon'];
  const down = new Map();
  input.pcEnabled = true;
  window.addEventListener('keydown', (e) => {
    if (!input.pcEnabled || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.code === 'KeyZ') { input.pcOctave = Math.max(1, input.pcOctave - 1); emit('status', 'pc', 'PC keys start at C' + input.pcOctave); return; }
    if (e.code === 'KeyX') { input.pcOctave = Math.min(7, input.pcOctave + 1); emit('status', 'pc', 'PC keys start at C' + input.pcOctave); return; }
    const i = PC_KEYS.indexOf(e.code);
    if (i < 0) return;
    e.preventDefault();
    const pitch = (input.pcOctave + 1) * 12 + i;
    down.set(e.code, pitch);
    input.emitNote(pitch, 90, 'pc', performance.now());
  });
  window.addEventListener('keyup', (e) => {
    const pitch = down.get(e.code);
    if (pitch != null) { down.delete(e.code); input.emitOff(pitch, 'pc'); }
  });
  input.pcKeyFor = (pitch) => {
    const i = pitch - (input.pcOctave + 1) * 12;
    if (i < 0 || i >= PC_KEYS.length) return '';
    const c = PC_KEYS[i];
    return c === 'Semicolon' ? ';' : c.replace('Key', '');
  };

  /* ---- Microphone: one note at a time, by autocorrelation ---- */
  let micStream = null, analyser = null, buf = null, micRaf = 0;
  let lastPitch = null, stable = 0, candidate = null, lastRms = 0, sounding = false;
  function detect(ctx) {
    analyser.getFloatTimeDomainData(buf);
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / buf.length);
    const thr = 0.012;
    if (rms < thr) {
      if (sounding && lastPitch != null) input.emitOff(lastPitch, 'mic');
      sounding = false; lastPitch = null; candidate = null; stable = 0; lastRms = rms;
      return;
    }
    const f = autocorrelate(buf, ctx.sampleRate);
    const onset = rms > lastRms * 1.6 && rms > thr * 2;
    lastRms = rms;
    if (f <= 0) return;
    const m = Math.round(69 + 12 * Math.log2(f / 440));
    if (m === candidate) stable++; else { candidate = m; stable = 1; }
    if (onset && sounding) { sounding = false; }
    if (stable >= 2 && (!sounding || m !== lastPitch)) {
      if (sounding && lastPitch != null) input.emitOff(lastPitch, 'mic');
      sounding = true; lastPitch = m;
      input.emitNote(m, 80, 'mic', performance.now() - input.micLatencyMs);
    }
  }
  function autocorrelate(b, sr) {
    const n = b.length;
    let best = -1, bestCorr = 0;
    const minLag = Math.floor(sr / 1500), maxLag = Math.floor(sr / 60);
    let prev = 1;
    for (let lag = minLag; lag < Math.min(maxLag, n / 2); lag++) {
      let c = 0, e1 = 0, e2 = 0;
      for (let i = 0; i < n - lag; i++) { c += b[i] * b[i + lag]; e1 += b[i] * b[i]; e2 += b[i + lag] * b[i + lag]; }
      const corr = c / Math.sqrt(e1 * e2 + 1e-12);
      if (corr > 0.9 && corr > bestCorr) { bestCorr = corr; best = lag; }
      else if (best > 0 && corr < prev) break;
      prev = corr;
    }
    return best > 0 ? sr / best : -1;
  }
  input.startMic = async function () {
    try {
      const ctx = (KP.audio.unlock(), new (window.AudioContext || window.webkitAudioContext)());
      micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const src = ctx.createMediaStreamSource(micStream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      buf = new Float32Array(analyser.fftSize);
      src.connect(analyser);
      const loop = () => { detect(ctx); micRaf = requestAnimationFrame(loop); };
      loop();
      input.micOn = true;
      return true;
    } catch (e) {
      emit('status', 'mic', 'The microphone was blocked or not found.');
      return false;
    }
  };
  input.stopMic = function () {
    cancelAnimationFrame(micRaf);
    if (micStream) micStream.getTracks().forEach((t) => t.stop());
    micStream = null; input.micOn = false;
  };
})();
