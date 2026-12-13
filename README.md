# KeyPath piano coach (version 1)

KeyPath teaches piano through songs. It cuts each song into short phrases, listens to every note you play on your MIDI keyboard, and decides what you practise next.

## Start it
1. Plug in your MIDI keyboard by USB before you open the app.
2. Double-click `start.bat` (best), or open `index.html` in Chrome or Edge.
3. If the browser asks to use MIDI devices, allow it. The top bar shows your keyboard's name when it is connected.
4. Open Settings and press "Set range", then your lowest and highest keys, so the screen piano matches your 64 keys.
5. Pick a song and press any piano key (or Start) to begin.

## How a practice goes
- New phrase: the app plays it first, then waits on each glowing key until you press it (wait mode).
- Then the notes fall in time at 60%, 80% and 100% speed. Hit them as they reach the line.
- After each drill the coach tells you what went right or wrong and picks the next drill by itself.
- A note you keep missing gets its own short spot drill until it is clean 3 times in a row.
- Learned phrases are joined in pairs, then you play the whole song. Learned songs come back for review after 1, 3, 7, 14 and 30 days.
- Click a phrase number on the left to practise that phrase next.

Keys: Space start or pause, R play again, Q listen, Enter next. Any piano key also moves on from the result screen.

## Your own songs
"Import MIDI" adds any .mid file. Pick the track with the tune; the top note of each chord is used.

## Progress
Progress is kept in this browser. Settings has "Save progress to a file" to back it up or move it to another PC.
Note: opening from `start.bat` and opening `index.html` directly keep separate progress, so stick to one.
The web version on GitHub Pages also keeps its own progress, separate from the copy on your PC. Use "Save progress to a file" and "Load progress" to move it between them.

Files: `index.html`, `style.css`, `js/` (notes, songs, MIDI file reader, sound, inputs, coach, app).
