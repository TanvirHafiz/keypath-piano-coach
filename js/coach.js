/* KeyPath coach: decides what to practise next from how every note was played.
   Rule-based and local. Each phrase climbs: wait mode -> 60% -> 80% -> 100%,
   neighbouring phrases are joined, then the whole song is played at 100%. */
(function () {
  const KP = (window.KP = window.KP || {});
  const LEVEL_TEMPO = [null, 0.6, 0.8, 1.0]; // level 0 = wait mode
  const REVIEW_DAYS = [1, 3, 7, 14, 30];
  const DAY = 86400000;
  const pct = (x) => Math.round(x * 100) + '%';

  function newProgress(song) {
    return {
      phrases: song.phrases.map(() => ({ level: 0, slow: 1, listened: false, misses: {}, fails: 0 })),
      joins: {},
      full: { level: 0, slow: 1 },
      mastered: false, masteredAt: null, reviewStep: 0, nextReview: null,
      lastPlayed: null, spot: null, focus: null, history: [], practiceMs: 0
    };
  }

  function phraseOf(song, idx) {
    return song.phrases.findIndex(([a, b]) => idx >= a && idx <= b);
  }

  function nextUnit(song, prog) {
    const P = song.phrases;
    const ph = prog.phrases;
    if (prog.spot) {
      const s = prog.spot;
      return { kind: 'spot', first: s.first, last: s.last, mode: s.mode, tempo: s.tempo, phrase: s.phrase,
        label: 'Spot drill: notes ' + (s.first + 1) + ' to ' + (s.last + 1) + ' (' + s.clean + ' of ' + s.need + ' clean)' };
    }
    // A phrase the player picked by hand comes first, until it moves up a level.
    let p = prog.focus != null && ph[prog.focus] && ph[prog.focus].level < 4 ? prog.focus : -1;
    if (p < 0) {
      prog.focus = null;
      for (let q = 1; q < P.length; q++) {
        if (ph[q - 1].level >= 4 && ph[q].level >= 4 && !prog.joins[q]) {
          return { kind: 'join', join: q, first: P[q - 1][0], last: P[q][1], mode: 'tempo', tempo: 0.9,
            label: 'Join phrases ' + q + ' and ' + (q + 1) + ' at 90% speed' };
        }
      }
      p = ph.findIndex((x) => x.level < 4);
    }
    if (p >= 0) {
      const x = ph[p];
      const [first, last] = P[p];
      const of = ' of ' + P.length;
      if (x.level === 0) {
        return { kind: 'phrase', phrase: p, first, last, mode: 'wait', tempo: 1, demo: !x.listened,
          label: 'Phrase ' + (p + 1) + of + ': wait mode, take your time' };
      }
      const tempo = Math.max(0.4, LEVEL_TEMPO[x.level] * x.slow);
      return { kind: 'phrase', phrase: p, first, last, mode: 'tempo', tempo,
        label: 'Phrase ' + (p + 1) + of + ' at ' + pct(tempo) + ' speed' };
    }
    const target = prog.mastered ? 1 : prog.full.level === 0 ? 0.8 : 1;
    const tempo = Math.max(0.5, target * prog.full.slow);
    return { kind: 'full', first: 0, last: song.notes.length - 1, mode: 'tempo', tempo,
      label: (prog.mastered ? 'Review: whole song' : 'Whole song') + ' at ' + pct(tempo) + ' speed' };
  }

  /* result.notes: [{idx, firstTry, hit, err}] where err is ms (positive = late). */
  function evaluate(song, prog, unit, result) {
    const ns = result.notes;
    const n = ns.length || 1;
    const right = ns.filter((x) => x.firstTry).length;
    const acc = right / n;
    const hits = ns.filter((x) => x.hit && x.err != null);
    const meanAbs = hits.length ? hits.reduce((s, x) => s + Math.abs(x.err), 0) / hits.length : 0;
    const meanSigned = hits.length ? hits.reduce((s, x) => s + x.err, 0) / hits.length : 0;
    const steady = unit.mode === 'wait' || meanAbs <= 140;
    const pass = acc >= 0.9 && steady;
    const now = Date.now();
    prog.lastPlayed = now;
    prog.history.push({ t: now, kind: unit.kind, acc: Math.round(acc * 100), ms: Math.round(meanAbs), tempo: unit.tempo, mode: unit.mode });
    if (prog.history.length > 300) prog.history.shift();

    // Count slips per note so repeated trouble spots stand out.
    for (const x of ns) {
      const p = phraseOf(song, x.idx);
      if (p < 0) continue;
      const m = prog.phrases[p].misses;
      if (!x.firstTry) m[x.idx] = (m[x.idx] || 0) + 1;
      else if (m[x.idx]) { m[x.idx] = Math.max(0, m[x.idx] - 0.5); if (!m[x.idx]) delete m[x.idx]; }
    }

    const score = right + ' of ' + ns.length + ' right first time';
    let msg = '', mood = pass ? 'good' : 'try';
    const timingTip = () => {
      if (unit.mode !== 'tempo' || hits.length < 3) return '';
      if (meanSigned > 60) return ' You land a little late on average, so look one note ahead.';
      if (meanSigned < -60) return ' You rush a little, so let the falling notes reach the line.';
      if (!steady) return ' The notes are right but the timing wobbles, so listen to the click.';
      return '';
    };
    const name = (i) => KP.noteName(song.notes[i].pitch);

    function maybeSpot(pIdx, tempoForDrill) {
      if (pIdx < 0) return false;
      const misses = prog.phrases[pIdx].misses;
      const slipped = ns.filter((x) => !x.firstTry).map((x) => x.idx);
      let worst = -1, worstCount = 0;
      for (const i of slipped) if ((misses[i] || 0) > worstCount) { worst = i; worstCount = misses[i]; }
      if (worst < 0 || worstCount < 3) return false;
      const [a, b] = song.phrases[pIdx];
      let first = Math.max(a, worst - 1), last = Math.min(b, worst + 2);
      if (last - first < 2) { first = Math.max(a, last - 2); last = Math.min(b, first + 3); }
      const wait = prog.phrases[pIdx].level === 0 || tempoForDrill == null;
      prog.spot = { phrase: pIdx, first, last, clean: 0, need: 3, mode: wait ? 'wait' : 'tempo', tempo: wait ? 1 : Math.max(0.4, tempoForDrill * 0.85) };
      const from = worst > 0 ? name(worst - 1) : null;
      msg = (from ? 'The move from ' + from + ' to ' + name(worst) : 'The first note, ' + name(worst) + ',') +
        ' keeps slipping. Let\'s play just notes ' + (first + 1) + ' to ' + (last + 1) + ' until they are clean 3 times in a row.';
      mood = 'focus';
      return true;
    }

    if (unit.kind === 'spot') {
      const s = prog.spot;
      if (!s) return { pass, acc, meanAbs, msg: '', mood };
      if (acc === 1 && steady) s.clean++; else s.clean = 0;
      if (s.clean >= s.need) {
        const m = prog.phrases[s.phrase].misses;
        for (let i = s.first; i <= s.last; i++) delete m[i];
        prog.spot = null;
        msg = 'Fixed. Those notes were clean 3 times in a row, so back to the full phrase.';
        mood = 'good';
      } else {
        msg = acc === 1 && steady ? 'Clean. ' + s.clean + ' of ' + s.need + ' done.' : 'Not quite, the count starts again. ' + score + '.' + timingTip();
        mood = acc === 1 ? 'good' : 'try';
      }
    } else if (unit.kind === 'phrase') {
      const x = prog.phrases[unit.phrase];
      x.listened = true;
      if (pass) {
        x.level++; x.slow = 1; x.fails = 0;
        if (prog.focus === unit.phrase) prog.focus = null;
        if (x.level >= 4) msg = 'Phrase ' + (unit.phrase + 1) + ' is learned at full speed.';
        else msg = score + '. Phrase ' + (unit.phrase + 1) + ' moves up to ' + pct(LEVEL_TEMPO[x.level]) + ' speed.';
      } else {
        x.fails++;
        if (!maybeSpot(unit.phrase, unit.mode === 'tempo' ? unit.tempo : null)) {
          if (unit.mode === 'tempo' && (acc < 0.7 || x.fails >= 3)) {
            x.slow = Math.max(0.6, Math.round((x.slow - 0.1) * 10) / 10);
            x.fails = 0;
            msg = score + '. Let\'s slow it to ' + pct(Math.max(0.4, LEVEL_TEMPO[x.level] * x.slow)) + ' and build it back up.';
          } else {
            msg = score + '. Close, play it once more.';
          }
        }
      }
    } else if (unit.kind === 'join') {
      if (pass) { prog.joins[unit.join] = true; msg = 'Phrases ' + unit.join + ' and ' + (unit.join + 1) + ' now flow together.'; }
      else if (!maybeSpot(phraseOf(song, (ns.find((x) => !x.firstTry) || ns[0]).idx), unit.tempo)) msg = score + '. Once more, keep going through the join.';
    } else if (unit.kind === 'full') {
      if (pass) {
        prog.full.slow = 1;
        if (prog.mastered) {
          prog.reviewStep = Math.min(REVIEW_DAYS.length - 1, prog.reviewStep + 1);
          prog.nextReview = now + REVIEW_DAYS[prog.reviewStep] * DAY;
          msg = 'Still in your hands. Next review in ' + REVIEW_DAYS[prog.reviewStep] + ' days.';
        } else if (prog.full.level === 0) {
          prog.full.level = 1;
          msg = 'The whole song at 80%. Now at full speed.';
        } else {
          prog.mastered = true; prog.masteredAt = now; prog.reviewStep = 0; prog.nextReview = now + DAY;
          msg = 'You can play ' + song.title + '! It will come back for a quick review tomorrow.';
          mood = 'win';
        }
      } else {
        const firstSlip = ns.find((x) => !x.firstTry);
        if (!(firstSlip && maybeSpot(phraseOf(song, firstSlip.idx), unit.tempo))) {
          if (acc < 0.75) prog.full.slow = Math.max(0.6, prog.full.slow - 0.1);
          msg = score + '.' + (acc < 0.75 ? ' A little slower next time.' : ' Once more from the top.');
        }
        if (prog.mastered) { prog.reviewStep = 0; prog.nextReview = now + DAY; }
      }
    }
    if (!/late|rush|wobble/.test(msg)) msg += timingTip();
    return { pass, acc, meanAbs, meanSigned, msg, mood };
  }

  function progressPercent(song, prog) {
    if (!prog) return 0;
    if (prog.mastered) return 100;
    const P = song.phrases.length;
    const levels = prog.phrases.reduce((s, x) => s + Math.min(4, x.level), 0);
    const joins = Object.keys(prog.joins).length;
    const total = P * 4 + Math.max(0, P - 1) + 2;
    return Math.round(((levels + joins + prog.full.level) / total) * 100);
  }

  /* Which song to play: reviews that are due, then the song in progress, then the next step up. */
  function suggest(songs, allProg) {
    const now = Date.now();
    const due = songs.filter((s) => allProg[s.id] && allProg[s.id].mastered && allProg[s.id].nextReview <= now);
    if (due.length) return { song: due[0], reason: due[0].title + ' is due for a quick review today.' };
    const mastered = songs.filter((s) => allProg[s.id] && allProg[s.id].mastered);
    const skill = mastered.length ? Math.max(...mastered.map((s) => s.rating)) : 1;
    const going = songs
      .filter((s) => allProg[s.id] && !allProg[s.id].mastered && allProg[s.id].lastPlayed)
      .sort((a, b) => allProg[b.id].lastPlayed - allProg[a.id].lastPlayed);
    if (going.length) return { song: going[0], reason: 'Carry on with ' + going[0].title + ', you are ' + progressPercent(going[0], allProg[going[0].id]) + '% there.' };
    const fresh = songs.filter((s) => !(allProg[s.id] && allProg[s.id].mastered)).sort((a, b) => a.rating - b.rating);
    if (!fresh.length) return { song: null, reason: 'Every song is learned. Import a MIDI file to add a new one.' };
    const next = fresh.find((s) => s.rating >= skill - 0.5) || fresh[0];
    return { song: next, reason: mastered.length ? next.title + ' is the next step up from what you can already play.' : 'Start with ' + next.title + ', the easiest song here.' };
  }

  KP.coach = { newProgress, nextUnit, evaluate, suggest, progressPercent, phraseOf, LEVEL_TEMPO };
})();
