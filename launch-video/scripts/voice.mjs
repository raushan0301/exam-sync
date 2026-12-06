// Scratch voiceover: macOS `say` per beat -> public/vo/<id>.wav, durations -> src/durations.json.
// Re-record: drop your own <id>.wav files into public/vo/ and run `npm run durations`.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
const narration = JSON.parse(readFileSync(root + 'src/narration.json', 'utf8'));
const voice = process.env.VOICE || 'Samantha';
const rate = process.env.RATE || '172';
const onlyDurations = process.argv.includes('--durations-only');
mkdirSync(root + 'public/vo', { recursive: true });
const durations = {};
for (const [id, text] of Object.entries(narration)) {
  const wav = `${root}public/vo/${id}.wav`;
  if (!onlyDurations) {
    const aiff = `${root}public/vo/${id}.aiff`;
    execFileSync('say', ['-v', voice, '-r', rate, '-o', aiff, text]);
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@44100', aiff, wav]);
    unlinkSync(aiff);
  }
  if (!existsSync(wav)) throw new Error('missing ' + wav);
  const info = execFileSync('afinfo', [wav]).toString();
  durations[id] = Number(/estimated duration: ([\d.]+)/.exec(info)[1]);
}
writeFileSync(root + 'src/durations.json', JSON.stringify(durations, null, 2));
const total = Object.values(durations).reduce((a, b) => a + b, 0);
console.log(`${Object.keys(durations).length} beats, ${total.toFixed(1)}s of voice`);
