# Exam-Sync launch video (Remotion)

A 1920×1080, 30 fps video, about 6.5 minutes long, laid out in the 8-section project-review format:

1. Team
2. Problem
3. Challenges
4. Solution
5. Workflow
6. Live demo
7. Results
8. Conclusion

## Edit
- **Team, mentor and college**: edit `src/team.ts`. Put photos in `public/team/` (square JPG/PNG) and set `photo: 'file.jpg'`.
- **Narration text**: edit `src/narration.json`, one entry per beat.
- **Visuals and timing**: `src/scenes.tsx` holds the beat list at the bottom.
  - Each beat lasts `max(min, voice + pad)` seconds.
- **Screenshots**: these are real app captures in `public/shots/`. To re-capture them, run `npm run capture`; it needs the local API on :3000 and the web app on :3001 with the demo data loaded.

## Voice
- `npm run voice`: generates a scratch voiceover with macOS `say` (`VOICE=Samantha RATE=172` by default) into `public/vo/<beat>.wav`.
- To use your own voice, record one WAV per beat with the same names (`p1.wav`, `d4.wav`, …) into `public/vo/`. Then run `npm run durations`; the timeline re-fits to your recordings.

## Preview / render
- `npm run studio`: live preview in the browser.
- `npm run render`: renders to `out/exam-sync-launch.mp4`.
- `node scripts/timeline.mjs`: prints each beat's start time.
