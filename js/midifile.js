/* KeyPath: standard MIDI file reader (format 0 and 1) and melody extraction. */
(function () {
  const KP = (window.KP = window.KP || {});

  KP.parseMidiFile = function (buffer) {
    const d = new DataView(buffer);
    let p = 0;
    const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
    const u32 = () => { const v = d.getUint32(p); p += 4; return v; };
    const u16 = () => { const v = d.getUint16(p); p += 2; return v; };
    const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };

    if (str(4) !== 'MThd') throw new Error('This is not a MIDI file.');
    const hlen = u32();
    const hstart = p;
    u16(); // format
    const ntracks = u16();
    const division = u16();
    if (division & 0x8000) throw new Error('This MIDI file uses SMPTE timing, which is not supported yet.');
    const ppq = division;
    p = hstart + hlen;

    let bpm = 0;
    const tracks = [];
    for (let t = 0; t < ntracks && p < d.byteLength; t++) {
      const id = str(4);
      const len = u32();
      const end = p + len;
      if (id !== 'MTrk') { p = end; continue; }
      let tick = 0, status = 0, name = '';
      const open = {};
      const notes = [];
      const channels = new Set();
      while (p < end) {
        tick += vlq();
        let b = d.getUint8(p);
        if (b & 0x80) { status = b; p++; }
        if (status === 0xff) {
          const type = d.getUint8(p++);
          const l = vlq();
          if (type === 0x51 && !bpm && l === 3) {
            const us = (d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2);
            bpm = 60000000 / us;
          }
          if (type === 0x03 && !name) { const save = p; name = str(l); p = save; }
          p += l;
          continue;
        }
        if (status === 0xf0 || status === 0xf7) { p += vlq(); continue; }
        const kind = status & 0xf0, ch = status & 0x0f;
        const a = d.getUint8(p++);
        const twoBytes = kind !== 0xc0 && kind !== 0xd0;
        const bb = twoBytes ? d.getUint8(p++) : 0;
        if (kind === 0x90 && bb > 0) {
          const key = ch * 128 + a;
          (open[key] = open[key] || []).push({ tick, vel: bb });
          channels.add(ch);
        } else if (kind === 0x80 || (kind === 0x90 && bb === 0)) {
          const key = ch * 128 + a;
          const on = open[key] && open[key].shift();
          if (on) notes.push({ pitch: a, start: on.tick / ppq, dur: Math.max(1 / 32, (tick - on.tick) / ppq), ch });
        }
      }
      p = end;
      notes.sort((x, y) => x.start - y.start || y.pitch - x.pitch);
      if (notes.length) {
        const drums = channels.size === 1 && channels.has(9);
        tracks.push({ name: name || 'Track ' + (t + 1), notes, drums });
      }
    }
    return { bpm: Math.round(bpm || 120), tracks };
  };

  /* Turn a track into a single melody line: keep the top note of each chord,
     round starts to a 1/16 beat, and cut notes so they never overlap. */
  KP.melodyFromTrack = function (notes) {
    const q = (x) => Math.round(x * 16) / 16;
    const byStart = new Map();
    for (const n of notes) {
      if (n.dur < 1 / 16) continue; // skip clicks and ghost notes
      const s = q(n.start);
      const cur = byStart.get(s);
      if (!cur || n.pitch > cur.pitch) byStart.set(s, { pitch: n.pitch, start: s, dur: Math.max(1 / 16, q(n.dur)) });
    }
    const out = [...byStart.values()].sort((a, b) => a.start - b.start);
    for (let i = 0; i < out.length - 1; i++) out[i].dur = Math.min(out[i].dur, out[i + 1].start - out[i].start);
    // Start the song at beat 0.
    const off = out.length ? Math.floor(out[0].start) : 0;
    out.forEach((n) => (n.start -= off));
    return out;
  };
})();
