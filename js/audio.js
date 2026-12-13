/* KeyPath: a small piano-like synth and metronome built on Web Audio. */
(function () {
  const KP = (window.KP = window.KP || {});
  let ctx = null, master = null;
  const voices = new Map();

  function ensure() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = 0.5;
      const comp = ctx.createDynamicsCompressor();
      master.connect(comp).connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  const freq = (m) => 440 * Math.pow(2, (m - 69) / 12);

  KP.audio = {
    enabled: true,
    volume: 0.5,
    unlock() { ensure(); },
    noteOn(m, vel = 90) {
      if (!this.enabled) return;
      const c = ensure();
      this.noteOff(m, 0.03);
      const t = c.currentTime;
      const g = c.createGain();
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(Math.min(12000, freq(m) * 8), t);
      f.frequency.exponentialRampToValueAtTime(Math.max(400, freq(m) * 2), t + 1.2);
      const peak = (0.15 + 0.35 * (vel / 127)) * this.volume * 2;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
      g.gain.exponentialRampToValueAtTime(peak * 0.35, t + 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
      const o1 = c.createOscillator(); o1.type = 'triangle'; o1.frequency.value = freq(m);
      const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq(m) * 2; o2.detune.value = 3;
      const g2 = c.createGain(); g2.gain.value = 0.35;
      o1.connect(f); o2.connect(g2).connect(f); f.connect(g).connect(master);
      o1.start(t); o2.start(t); o1.stop(t + 3.6); o2.stop(t + 3.6);
      voices.set(m, { g, o1, o2 });
    },
    noteOff(m, release = 0.25) {
      const v = voices.get(m);
      if (!v || !ctx) return;
      const t = ctx.currentTime;
      try {
        v.g.gain.cancelScheduledValues(t);
        v.g.gain.setValueAtTime(Math.max(0.0001, v.g.gain.value), t);
        v.g.gain.exponentialRampToValueAtTime(0.0001, t + release);
        v.o1.stop(t + release + 0.05); v.o2.stop(t + release + 0.05);
      } catch (e) { /* already stopped */ }
      voices.delete(m);
    },
    click(accent) {
      const c = ensure();
      const t = c.currentTime;
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = accent ? 1600 : 1100;
      g.gain.setValueAtTime(0.25 * this.volume * 2, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(master);
      o.start(t); o.stop(t + 0.06);
    },
    allOff() { for (const m of [...voices.keys()]) this.noteOff(m, 0.05); }
  };
})();
