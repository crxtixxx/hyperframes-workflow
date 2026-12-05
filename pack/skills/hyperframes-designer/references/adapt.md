# Adapt to the brief

The most common way a generated film fails is not bad art. It is **the wrong pace
for its content**: a benchmark cut like a launch ad, a data story where every number
counts up at once, an explainer that never lets a frame hold, a title card that
fades instead of landing.

Pace is not a style preference and it is not this skill's house rhythm. It is one of
the things `SPEC.md` decides, per film, from the film's content.

## The `RHYTHM:` line

Write it into `SPEC.md` next to `LOOK:`. Seven fields, all derived:

```text
RHYTHM:  cut cadence __ s (range) | longest hold __ s | motion density: __ things
         moving at once | camera: __ | type: hold __ s + __ s/word, entrance __ |
         transitions: __ kinds, __ of seams hard cuts | sound: __ events/s
```

Not every field is a number — three of them name a camera behaviour, a transition mix and
a sound density — but every one is a decision, and each is filled in before the build.

Every one of the numeric fields is a range, and the film may move inside the range from
beat to beat. What is not allowed is a film whose range came from a different kind of
film.

## Fit the profile to the runtime

**A profile is per beat. The film has one runtime. When they disagree, the runtime wins,
and you scale the profile and write the scaled numbers into `RHYTHM:`.**

Before the build, do this arithmetic:

```text
content beats   = the shots that carry content — count the SHOTS: line, then EXCLUDE
                  the intro/hook and the end card (they are the two things subtracted
                  next; counting them here as well would double-count them)
intro           = the hook, about 8% of the runtime (`story.md` §4) — say the number
end-card hold   = from the type file you are building against, else at least 2 s
budget          = duration − intro − end-card hold
hold per beat   = budget ÷ content beats
```

- If `hold per beat` is **inside** the profile's range, take the profile unchanged.
- If it is **below** the range's floor, the film cannot carry that many beats at that
  pace: either cut beats, or scale every hold down by `budget ÷ (beats × profile hold)`
  and state the scaled figure. Cutting beats is usually the better film; scaling is
  legitimate when every beat is load-bearing.
- If it is **above** the range's ceiling, the profile is asking for more beats than the
  runtime wants — add a beat, or hold the longest one and accept a slower film.

The worked failure this rule exists for: `adapt.md`'s data profile asks for a 7–10 s hold
while the data draws, and a 20 s film carrying three benchmarks and an end card has
`(20 − 2.5 − 2.5) ÷ 3 ≈ 5 s` per number — 2.5 s of hook, a 2.5 s end card, three content
beats. Five seconds is below the range's floor, so the holds scale to ~5 s and the scaled
figure goes in `RHYTHM:`. A 12 s version of the same film is tighter still: three content
beats share `12 − 1.0 − 2.5 = 8.5 s`, so ≈ 2.8 s each. A profile number that the film's
own arithmetic cannot reach was never a requirement; it was a starting point for a longer
film.

## Derive it from three inputs

| Input | What it sets |
| --- | --- |
| **Film kind** (launch, product, explainer, data, kinetic type, music-led, character, vertical) | the base ranges — start from the type file, then the table below |
| **Information density** — how much the viewer must *read* versus *see* | hold lengths. Reading scales with words; seeing scales with motion |
| **Whether it is music-led** | whether the cut or the content carries the rhythm, and the beat grid |

## Starting profiles

These are **starting points to adapt, not rules to satisfy**, and the type file wins
where it speaks.

**Where the numbers come from, honestly.** Some are the tool's own measured figures —
mark those `(shipped)` — and live in `motion.md` (*Rhythm*, *Titles*, *Holds*,
*Transitions with a cause*), `spec.md` (*Composition numbers*), `film.md` (*Short motion
pieces*) or a type file. The rest are **this skill's analogues** — sensible starting
points derived by analogy for kinds the shipped docs do not give a cadence for. Mark
those `(ours)`. An analogue is not a measurement, and it must not be quoted back as one.

| Kind | Cut cadence | Longest hold | Motion density | Camera | Type |
| --- | --- | --- | --- | --- | --- |
| **Launch / promo** | 1.8–3 s average, with 0.13–0.8 s montage bursts (shipped) | 2–3 s on the payoff and the end card (shipped, `story.md` §4) | 1 hero move a beat, secondary moves 50–70% as far, offset (shipped) | pushes and pans 0.3–0.6 s, one per shot (shipped; `types/launch.md` gives 0.4–0.6 s for screen products) | lands, then dead still; last line ≥ 2 s (shipped) |
| **Product / object** | 1.5–3 s, slower at the reveal (ours) | 2–4 s on the macro and the end card (ours) | one move per shot; the object itself may move continuously | slow orbit 3–5°/s (shipped); nothing else | 1–3 words, display scale |
| **Explainer / how it works** | 3–6 s per beat (ours) | as long as the step takes | few, purposeful; the UI or the diagram does the moving | moves only to reframe | each line held 0.5 s + 0.3 s/word (shipped) |
| **Data / benchmark / chart** | **no montage**; one beat per number or per chart stage (shipped) | **up to 7–10 s** on a film long enough for it (shipped) — scale to the runtime (§ Fit the profile) | one thing draws at a time (shipped) | one dive into the value that matters, then out | a number runs 1.2–1.6 s then holds (shipped); tabular figures |
| **Vertical / social** | shots 1–2 s, a new beat every 2–4 s, payoff before the swipe (shipped, `types/vertical.md`) | short; the swipe is the cut | one idea a shot | none, or one push | type ×1.35 for the smaller screen |
| **Kinetic type** | on the beat, or 0.8–1.5 s without music (ours) | a line held for its words, last line ≥ 2 s (shipped) | one line on screen, one entrance | none, or one move across the whole piece | 3–7 words a scene (shipped) |
| **Music-led** | frames/beat = `fps × 60 / BPM`, cut on the beat, layout change on the bar | one bar on the payoff | rises and falls with the track | follows the energy sections | holds at least one beat to be read |
| **Character / story short** | 2–4 s, longer on acting beats (ours) | the acting beat decides | the character acts; background stays calm | holds while acting happens | titles never compete with the acting |

Anchors that hold across kinds, all from `motion.md`: a fast move takes 0.3–0.6 s; an
exit is 40–50% shorter than its entrance; the next element starts when the previous
is 30–50% done; letters stagger about a frame, words 60–120 ms, list items 40–80 ms;
a line the viewer reads holds about 0.5 s plus 0.3 s a word, and the film's last
line at least 2 s.

## The anti-one-pace check

Do this at the same gate as Gate 2, and again on the rendered frames.

1. **Read your `RHYTHM:` line and the type file's pacing note side by side.** Where
   they disagree, the type file wins or you say why.
2. **Name the last film's pace.** If the profile you just wrote is the profile you
   wrote for the previous film, and the kinds differ, you have inherited it. Re-derive.
3. **Check the frames.** The `snapshot --review` beat strip gives each scene at its
   start and middle. If every cut lands on the same interval, or every scene holds
   for the same length, the profile is not being applied — it is a decoration in a
   file.
4. **Check the busiest frame and the quietest frame.** A data film should have at
   least one frame where only one thing is moving. A launch film should have at least
   one frame where three or more are.

## Mismatches to look for

| What you see | What it means |
| --- | --- |
| A data film whose shots average under 1.5 s | a montage pace applied to content that needs to be read |
| Every number in a film counting up simultaneously | no `data.md` reading order; one number at a time |
| A frame with six things moving | no hero move; secondary moves were not subordinated |
| Three consecutive frames that look the same | the hold is longer than the information; cut the words or cut the beat |
| Every scene entering with the same move at the same length | the rhythm profile is not in the build |
| A film that reads as fast but has no beat to land on | speed without a hold; `motion.md`, *Arrive slow, leave clean* |
| A datum that holds for 0.4 s | below the floor for reading; cut words, never shrink type |

If the profile was wrong, change the profile. If the profile was right and the
frames do not match it, the build is wrong.
