# Sound Check

A hearing screening that runs in the browser — and that refuses to give you a
decibel number it cannot honestly measure.

**Live: https://meerab-pro.github.io/sound-check/**

Built for the Steel City Codes Healthcare Hackathon (healthcare & accessibility).

## What it does

Plays pure tones through your headphones and finds the quietest level you can
hear at 500, 1000, 2000, 4000 and 8000 Hz, using the same procedure clinical
audiometry uses. Then it tells you the **shape** of your hearing — which part
of the range you hear worst — and which speech sounds live there.

## What it refuses to do

It will not tell you your hearing in decibels. A decibel of hearing level means
a loudness measured against a reference, through calibrated headphones, in a
room built to be quiet. A browser knows none of those things. Every frequency
is therefore reported as a difference from your own 1 kHz result, because a
missing calibration cancels out of a difference and does not cancel out of an
absolute.

It also refuses when:

- you are on speakers rather than headphones
- you answered too many of the silent turns
- 1 kHz never settled, so there is nothing to compare against
- fewer than three frequencies gave a steady answer

## How the measurement works

- **Down 10, up 5.** Hear a tone, the next is 10 dB quieter. Miss one, the next
  is 5 dB louder. That is the modified Hughson–Westlake procedure.
- **Two of three, ascending.** A threshold only counts after two answers at the
  same level while the tones were getting louder.
- **Silent turns.** About one turn in five plays nothing. Answer more than a
  third of those and the result is thrown away instead of shown.
- **25 ms fades.** A tone switched on instantly clicks, and a click contains
  every frequency at once — you would hear the click, not the 8 kHz tone.
- **Random gaps.** A steady rhythm teaches you when to press.
- **Early presses discarded.** Anything pressed before the tone starts does not
  count.

## Accessibility

Keyboard-only throughout (space bar answers). Every chart is also a table.
Focus moves to each new step so a screen reader follows. No timers, no score,
no rush. Honours `prefers-reduced-motion`. Works offline after the first
visit. No account, no upload, no storage — the result lives in the tab and
leaves with it.

## Built with

Plain HTML, CSS and JavaScript. No framework, no build step, no dependencies.
Web Audio API for the tones. A raymarched WebGL shader for the rings in the
header. GitHub Pages, deployed by a workflow that runs the tests first.

## Running it

```
python3 -m http.server 8148
```

Then open http://127.0.0.1:8148/ — it needs to be served, not opened as a file,
because it uses ES modules.

## Tests

```
node --test tests/
```

33 unit tests over `js/audiometry.js`, which holds every measurement decision
and has no interface and no sound in it. The deploy workflow runs them and
will not publish if any fail.

`?selftest` shortens the timings and lets an automated browser check answer the
tones in place of a finger; 68 browser checks run against it on desktop and
phone sizes.

## Credit

The idea was suggested by an AI coding assistant, which also wrote the code.
The clinical procedure, the WHO figures and the speech-frequency ranges come
from the sources listed on the About page.
