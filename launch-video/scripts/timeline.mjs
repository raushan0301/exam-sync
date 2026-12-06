// Prints each beat's start frame/time (mirror of src/Video.tsx timeline) — handy for stills.
import { readFileSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
const d = JSON.parse(readFileSync(root + 'src/durations.json', 'utf8'));
const src = readFileSync(root + 'src/scenes.tsx', 'utf8').split('export const beats')[1];
const beats = [];
for (const line of src.split('\n')) {
  let m = /sec\((\d)\)/.exec(line);
  if (m) { beats.push({ id: 'sec' + m[1], min: 2.2, voice: false }); continue; }
  m = /id: '(\w+)'/.exec(line);
  if (m) beats.push({ id: m[1], min: Number(/min: ([\d.]+)/.exec(line)?.[1] ?? 0), pad: Number(/pad: ([\d.]+)/.exec(line)?.[1] ?? 1.4) });
}
let at = 0;
for (const b of beats) {
  const vo = b.voice === false ? 0 : d[b.id] ?? 0;
  const f = Math.round(Math.max(b.min, vo + 0.35 + (b.pad ?? 1.4)) * 30);
  console.log(b.id.padEnd(11), String(at).padStart(6), (at / 30).toFixed(1).padStart(7) + 's', (f / 30).toFixed(1) + 's');
  at += f - 8;
}
console.log('total', ((at + 8) / 30 / 60).toFixed(2), 'min');
