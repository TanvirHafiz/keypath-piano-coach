/* KeyPath: note helpers and song text format.
   A melody is written as space-separated tokens "E4:1" (note:beats) or "r:1" (rest). */
(function () {
  const KP = (window.KP = window.KP || {});
  KP.NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  KP.noteName = (m) => KP.NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  KP.pitchClass = (m) => KP.NAMES[((m % 12) + 12) % 12];
  KP.isBlack = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

  const BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  KP.parseNote = function (s) {
    const m = /^([A-Ga-g])(#|b)?(-?\d)$/.exec(s.trim());
    if (!m) throw new Error('Bad note: ' + s);
    let p = BASE[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    return p + (parseInt(m[3], 10) + 1) * 12;
  };

  KP.parseMelody = function (str) {
    const notes = [];
    let t = 0;
    for (const tok of str.trim().split(/\s+/)) {
      const [n, d] = tok.split(':');
      const dur = parseFloat(d);
      if (!(dur > 0)) throw new Error('Bad duration: ' + tok);
      if (n.toLowerCase() !== 'r') notes.push({ pitch: KP.parseNote(n), start: t, dur });
      t += dur;
    }
    return notes;
  };

  /* Cut a melody into phrases of about 4 to 10 notes at natural breaks.
     Returns an array of [firstIndex, lastIndex] (inclusive). */
  KP.splitPhrases = function (notes) {
    if (!notes.length) return [];
    const durs = notes.map((n) => n.dur).sort((a, b) => a - b);
    const median = durs[Math.floor(durs.length / 2)];
    const phrases = [];
    let first = 0;
    for (let i = 0; i < notes.length; i++) {
      const count = i - first + 1;
      const n = notes[i];
      const next = notes[i + 1];
      const gap = next ? next.start - (n.start + n.dur) : 0;
      const longNote = n.dur >= 2 * median - 1e-9;
      const natural = count >= 4 && (longNote || gap >= 1);
      const tooLong = (count >= 8 && n.dur >= median * 1.5) || count >= 10;
      if (natural || tooLong || !next) {
        phrases.push([first, i]);
        first = i + 1;
      }
    }
    // Merge a tiny last phrase into the one before it.
    if (phrases.length > 1) {
      const last = phrases[phrases.length - 1];
      if (last[1] - last[0] + 1 < 3) {
        phrases.pop();
        phrases[phrases.length - 1][1] = last[1];
      }
    }
    return phrases;
  };

  /* Difficulty from 1 (easiest) to 10, from range, black keys, jumps, rhythm and speed. */
  KP.rateSong = function (song) {
    const ns = song.notes;
    if (!ns.length) return 1;
    const pitches = ns.map((n) => n.pitch);
    const range = Math.max(...pitches) - Math.min(...pitches);
    const black = ns.filter((n) => KP.isBlack(n.pitch)).length / ns.length;
    let maxLeap = 0, leapSum = 0;
    for (let i = 1; i < ns.length; i++) {
      const l = Math.abs(ns[i].pitch - ns[i - 1].pitch);
      maxLeap = Math.max(maxLeap, l);
      leapSum += l;
    }
    const avgLeap = ns.length > 1 ? leapSum / (ns.length - 1) : 0;
    const rhythms = new Set(ns.map((n) => n.dur)).size;
    const shortestSec = Math.min(...ns.map((n) => n.dur)) * 60 / song.bpm;
    const score =
      1 +
      range / 8 +
      black * 5 +
      maxLeap / 8 +
      avgLeap / 4 +
      (rhythms - 1) * 0.4 +
      Math.max(0, 0.4 - shortestSec) * 6 +
      Math.min(ns.length, 100) / 50;
    return Math.max(1, Math.min(10, Math.round(score * 10) / 10));
  };
})();
