# Sound Check

A hearing screening that runs in the browser — one ear at a time, every
threshold worked out twice by two different methods, and a flat refusal to give
you a decibel number it cannot honestly measure.

**Live: https://meerab-pro.github.io/sound-check/**

Built for the Steel City Codes Healthcare Hackathon (healthcare & accessibility).

## What it does

Plays pure tones into one ear at a time and finds the quietest level you can
hear at each frequency, using the procedure clinical audiometry uses. Then it
tells you the **shape** of your hearing, whether your **two ears match**, and
which speech sounds live in your weakest range.

- **Quick run** — 1, 2 and 4 kHz in each ear, about 3 minutes.
- **Full run** — 500 Hz to 8 kHz including 3 and 6 kHz, about 7 minutes.

## What it refuses to do

It will not tell you your hearing in decibels. A decibel of hearing level means
a loudness measured against a reference, through calibrated headphones, in a
room built to be quiet. A browser knows none of those things. Everything is
therefore reported as a difference from your better ear at 1 kHz, because a
missing calibration cancels out of a difference and does not cancel out of an
absolute.

It also refuses when:

- you are on speakers rather than headphones
- your headphones are not sending each ear its own sound
- you answered too many of the silent turns
- neither ear settled at 1 kHz, so there is nothing to compare against
- fewer than four ear-and-tone blocks gave a steady answer

And it drops individual results when the two estimators disagree.

## How the measurement works

- **One ear at a time.** A difference between the ears is the finding most
  worth catching, and a test that plays to both at once can never see it.
- **A left/right check first.** A tone plays in the right channel alone and you
  say which side it came from. Headphones on the wrong way round are corrected
  in software; headphones that cannot separate the ears end the test.
- **Down 10, up 5.** Hear a tone, the next is 10 dB quieter. Miss one, the next
  is 5 dB louder. Modified Hughson–Westlake.
- **Two of three, ascending.** A threshold only counts after two answers at the
  same level while the tones were getting louder.
- **Then worked out again.** The same answers feed a Bayesian listener model
  (QUEST/ZEST): a probability distribution over the threshold, reweighted by
  the likelihood of each answer. The two methods share no assumptions. More
  than 12 dB apart and the result is dropped rather than reported.
- **Seeded from what we know.** Each block starts near the previous result
  instead of at the top of the ladder, which is most of what makes fourteen
  blocks finish in minutes.
- **Silent turns.** About one turn in six plays nothing. Answer more than a
  third of those and the result is thrown away instead of shown.
- **25 ms fades.** A tone switched on instantly clicks, and a click contains
  every frequency at once — you would hear the click, not the 8 kHz tone.
- **Random gaps, early presses discarded.** A steady rhythm teaches you when to
  press.
- **Optional room watching.** With the microphone on, the page takes a quiet
  baseline and flags tones played while the room was well above it. Echo
  cancellation, noise suppression and automatic gain control are all turned
  off, because all three remove the thing being measured. Nothing is recorded
  or sent anywhere.

## Accessibility

Keyboard-only throughout (space bar answers). An adjustable answer window, so
a slow hand is not recorded as a deaf ear. Every chart is also a table. Right
and left differ in shape as well as colour (circles and crosses, as on a real
audiogram). Focus moves to each new step so a screen reader follows. No timers,
no score. Honours `prefers-reduced-motion`. Works offline after the first
visit. No account and no upload — you can save a plain-text copy, written
straight to your own device, to take to a clinic.

## Built with

Plain HTML, CSS and JavaScript. No framework, no build step, no dependencies.
Web Audio API for the tones and the stereo routing, an analyser node for the
room, a raymarched WebGL shader for the rings in the header. GitHub Pages,
deployed by a workflow that runs the tests first.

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

68 unit tests over `js/audiometry.js`, `js/tones.js` and `js/room.js`, which
hold every measurement decision and have no interface and no sound in them.
The deploy workflow runs them and will not publish if any fail.

`?selftest` shortens the timings and lets an automated browser answer the tones
in place of a finger; 102 browser checks run against it on desktop and phone
sizes, including the swapped-headphone path and the microphone path.

## Credit

The idea was suggested by an AI coding assistant, which also wrote the code.
The clinical procedure, the Bayesian method, the WHO figures and the
speech-frequency ranges come from the sources listed on the About page.
