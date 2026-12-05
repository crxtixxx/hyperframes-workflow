# Iterate

Two loops at the end of a film, and they behave differently.

- **Compliance** — `check`, lint, the contract. Once, then fix.
- **The picture** — looking at frames and changing the film. This is where it gets good.

`mode.md` sets how much of each runs; `quick` takes the floor and stops. What follows is
the methodical pass.

## The pass

```bash
npx hyperframes check --json                              # errors first, then warnings
npx hyperframes check --at-transitions                    # sample every seam mid-flight
npx hyperframes snapshot --review                         # beats, seams, phone width
npx hyperframes snapshot --at 0,3.5,11.2 --zoom '#hero'   # the shots that matter, cropped
npx hyperframes snapshot --at 2,9 --against ref.mp4       # against a reference, pair sheet
```

A plain `snapshot` (not `--review`) also writes `contact-sheet.jpg`, the fastest
whole-film view; `--review` writes the three review sheets instead.

Then **open the images and read them**, and run the loop exactly as
`$HF/references/review.md` prescribes — rank findings P0/P1/P2, fix every P0 and the P1s
worth their time, text before timing before detail, snapshot only what you changed, and
a second full pass only if a P0 is still open. **That file owns the loop. This one owns
the checks below**, which are the ones that survive a passing `check`.

## Fact or opinion

Two kinds of finding, two different responses.

- **Contract-level** — the thing is broken or unreadable. Fix it, no argument.
- **Judgement** — the thing is a choice. Fix it, or keep it and say why. `check`'s
  contrast and type-size warnings are judgement: a deliberately low-contrast legal
  line, a small mono spec row and a dark macro are all legitimate when they are not
  the primary read. Do not flatten a moody film to satisfy a ratio it was never
  meant to meet.

Nothing in the list below is a creative mandate. Each is either a defect or a
question, and each candidate fix is measured against the `LOOK:` and `RHYTHM:` lines
you already wrote — not against a house style.

## The checks that catch real damage

In rough order of how much they cost when they land in a delivery.

1. **CONTRACT — the end card is complete when its hold begins.** Time the last thing
   that changes on it. `types/launch.md` puts a launch end card at 1.5–3 s; a card
   still building in the last second is a card nobody read.
2. **CONTRACT — connectors touch what they point at.** A leader line, pointer, tick,
   arrow or label on a part: measure it. `snapshot --zoom '<selector>'`, or read the
   geometry back in the browser. Never eyeball it, and always give a length a unit —
   a width assigned as a bare number is silently zero and renders nothing at all.
3. **CONTRACT — keyframes are finite and `repeat: -1` is absent.** The contract bans
   it; a module-level loop over `t` that never resolves is the same defect wearing a
   different hat.
4. **JUDGEMENT — no two full compositions at once.** Sample the *middle* of a
   crossfade, a cut or a wipe, not just the endpoints. Two scenes both near full
   opacity give a muddy frame that reads as a mistake; `--at-transitions` samples
   every seam for you.
5. **CONTRACT — frame 0 is designed, and the last frame holds.** Frame 0 is the
   thumbnail on every player. Never black, never a logo alone, never an empty stage.
6. **JUDGEMENT — the `RHYTHM:` line matches the frames.** Read the beat strip: if
   every cut lands on the same interval, or every scene holds for the same length,
   the profile is a decoration in a file (`adapt.md`, *The anti-one-pace check*).
7. **JUDGEMENT — the `LOOK:` line held.** Compare the first shot, a middle shot and
   the end card. Same ground, same faces, same accent ration. A film whose look drifted
   shot by shot reads as stitched.
8. **CONTRACT — `SHOTS:` re-checked in pixels.** Lay the sampled frames side by side.
   If two adjacent frames read as the same shot, the film has fewer shots than it
   claims.
9. **JUDGEMENT — type is not sitting on the hero while the camera moves.** When a
   shot pushes in on an object, whatever the push passes under is unlikely to still
   read. Move the type with the crop, clear it before the push, or give it the empty
   side.
10. **JUDGEMENT — anything cyclic finishes before the hold.** A repeating sweep,
    sheen, pulse or shimmer driven off timeline time must complete before the final
    hold. A shine frozen mid-pill during the last second looks like a rendering
    fault, not a finish.
11. **JUDGEMENT — nothing drifts after it lands.** Titles that keep sliding or
    shrinking, a slow permanent bob, an idle breath on something that is not a
    character (`motion.md`, *Defaults that look generated*).
12. **CONTRACT — compression honesty.** Full-screen linear gradients band on a dark
    ground. On accents, `look.md` (*Video facts*) is exact: **an accent at 5% opacity
    disappears** in compression, **15–25% is for atmosphere**, and full saturation is
    for the focal element. Check the render, not the preview.
13. **CONTRACT — every timed clip actually appears, because `check` will not tell you.**
    A scene's clock is **local**: inside a sub-composition, a clip's `data-start` is
    measured from the scene's own start (`format.md`), so a `data-start` borrowed from
    global time silently starts after its own scene has ended and the element never
    shows. A build with absolute starts inside a shorter scene has **passed `check` with
    0 errors** — the lint does not fire. Read the contact sheet for every scene and
    confirm the words you expect are on it; a scene that is missing its text is a
    mounting bug, not a timing tweak.

## Finishing

Write the pass up as `REVIEW.md` (`review.md` §4): what you measured, what you only
looked at, what was changed, what was kept on purpose and why, the weakest shot, and
the storylines you did not build. Then fix what it lists, re-render the affected
range, and look at that range again.

If a fix changes a beat, change its sound on the same timeline so the two stay
together — never a separate list of cue times.
