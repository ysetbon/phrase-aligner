// Test phrases for tests/check_page.mjs, written as MIDI files.
//
// phrase(): an original 8-bar phrase in 4/4 "played" with tempo drift, timing jitter, a late note,
// a brushed wrong key and a slowing ending. It used to be the page's built-in example; the page now
// opens empty, and the tests open this file the way a person would.

function mulberry(seed) {
  let s = seed;
  return () => {
    s |= 0; s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** Notes as {pitch, t0, t1, vel, hand}, times in seconds. */
export function phrase() {
  const rnd = mulberry(20261205), g = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
  const mel = [[76, 0, 1], [79, 1, 1], [84, 2, 1.5], [83, 3.5, .5], [81, 4, 1], [77, 5, 1], [74, 6, 2], [76, 8, .5], [77, 8.5, .5], [79, 9, 1],
    [81, 10, 1], [79, 11, 1], [76, 12, 3], [72, 16, 1], [76, 17, 1], [81, 18, 1.5], [79, 19.5, .5], [77, 20, 1], [81, 21, 1], [84, 22, 2],
    [86, 24, .5], [84, 24.5, .5], [83, 25, 1], [79, 26, 1], [74, 27, 1], [72, 28, 4]];
  const chords = [[48, 55, 64], [53, 60, 69], [55, 62, 71], [48, 55, 64], [57, 64, 72], [53, 60, 69], [55, 62, 71], [48, 55, 64]];
  const sc = [];
  for (const [p, b, l] of mel) sc.push({ p, b, l, v: 78 + g() * 12, rh: 1, late: b === 18 ? 0.078 : 0 });
  sc.push({ p: 73, b: 9.03, l: 0.07, v: 34, rh: 1, late: 0 });                 // a finger brushing a wrong key
  chords.forEach((c, bar) => {
    const pat = bar === 7 ? [0, 1, 2, 1] : [0, 1, 2, 1, 0, 1, 2, 1];
    pat.forEach((k, i) => sc.push({ p: c[k], b: bar * 4 + i * 0.5, l: bar === 7 && i === 3 ? 2.5 : 0.5, v: 52 + g() * 8, rh: 0 }));
  });
  const tempo = b => { let bpm = 94 * (1 + 0.05 * Math.sin(b / 32 * Math.PI * 4)); if (b > 26) bpm *= 1 - 0.28 * (b - 26) / 6; return bpm; };
  const tAt = b => { let t = 0.6; for (let x = 0; x < b; x += 0.125) t += 0.125 * 60 / tempo(x); return t; };
  return sc.map(n => {
    const t0 = tAt(n.b) + g() * 0.024 + (n.rh ? 0 : 0.006) + (n.late || 0);
    const t1 = tAt(n.b + n.l * (n.rh ? 0.86 + 0.1 * rnd() : 0.7 + 0.28 * rnd()));
    return { pitch: n.p, t0, t1: Math.max(t0 + 0.05, t1), vel: Math.round(n.v), hand: n.rh ? 'R' : 'L' };
  }).sort((a, b) => a.t0 - b.t0);
}

/** A steady phrase: `bars` bars of eighth notes at `bpm`, every note exactly on the grid. */
export function steady(bars = 4, bpm = 120, beatsPerBar = 4) {
  const notes = [], beat = 60 / bpm;
  for (let i = 0; i < bars * beatsPerBar * 2; i++) {
    const t0 = 0.5 + i * beat / 2;
    notes.push({ pitch: 60 + (i % 8), t0, t1: t0 + beat / 2 * 0.9, vel: 80, hand: 'R' });
  }
  return notes;
}

const vlq = n => { const out = [n & 127]; while ((n >>= 7)) out.unshift((n & 127) | 128); return out; };

/** A format-0 MIDI file (480 ticks a quarter, 120 bpm, so 960 ticks a second) holding `notes`. */
export function midi(notes) {
  const ev = [];
  for (const n of notes) {
    ev.push({ tick: Math.round(n.t0 * 960), on: 1, n });
    ev.push({ tick: Math.round(n.t1 * 960), on: 0, n });
  }
  ev.sort((a, b) => a.tick - b.tick || a.on - b.on);               // a note-off before a note-on at the same tick
  const body = [0, 0xFF, 0x51, 3, 0x07, 0xA1, 0x20];               // tempo: 500000 us a quarter
  let last = 0;
  for (const e of ev) {
    body.push(...vlq(e.tick - last), e.on ? 0x90 : 0x80, e.n.pitch, e.on ? e.n.vel : 0);
    last = e.tick;
  }
  body.push(0, 0xFF, 0x2F, 0);
  const u32 = x => [x >>> 24 & 255, x >>> 16 & 255, x >>> 8 & 255, x & 255];
  return Buffer.from([...Buffer.from('MThd'), ...u32(6), 0, 0, 0, 1, 0x01, 0xE0, ...Buffer.from('MTrk'), ...u32(body.length), ...body]);
}

/** Count the notes in a MIDI file (note-ons with a velocity), and its tracks. */
export function readMidi(buf) {
  const d = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 0;
  const tag = () => { const s = String.fromCharCode(...buf.subarray(p, p + 4)); p += 4; return s; };
  const vl = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 127); } while (b & 128); return v; };
  if (tag() !== 'MThd') throw new Error('not a MIDI file');
  const hl = d.getUint32(p); p += 4; const tracks = d.getUint16(p + 2); p += hl;
  let notes = 0, tempos = 0, found = 0;
  while (p + 8 <= buf.length) {
    const id = tag(), len = d.getUint32(p); p += 4; const end = p + len;
    if (id !== 'MTrk') { p = end; continue; }
    found++;
    let status = 0;
    while (p < end) {
      vl();
      let st = d.getUint8(p);
      if (st & 128) { status = st; p++; } else st = status;
      if (st === 0xFF) { const type = d.getUint8(p++), l = vl(); if (type === 0x51) tempos++; p += l; }
      else if (st === 0xF0 || st === 0xF7) p += vl();
      else { const hi = st & 0xF0; p++; let v = 0; if (hi !== 0xC0 && hi !== 0xD0) v = d.getUint8(p++); if (hi === 0x90 && v > 0) notes++; }
    }
  }
  return { tracks, found, notes, tempos };
}
