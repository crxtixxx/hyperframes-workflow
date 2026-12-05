# Mode

Mode is the film's **process rigour**: how much it thinks, checks and reviews before
it ships. It is deliberately separate from complexity and effort (`SKILL.md` §2), so
a complex scene can be built fast, and a simple one can be taken seriously.

## The floor — never dropped, in any mode

These five are not checks, they are what makes the artefact valid. A `quick` film
that fails any of them is not a fast film, it is a broken one.

1. **`npx hyperframes check` is clean of errors and of floor-breaking warnings** — a
   file that does not render is not a delivery, and `first_frame_empty` or `line_unread`
   as a *warning* is still floor item 2 or 4 failing below.
2. **Frame 0 is designed.** It is the thumbnail on every player. Never black, never
   an empty stage, never a logo alone.
3. **The end card is complete when its hold begins**, and held still through that
   hold. The figure is the **hold** — the settled time, after the card has finished
   entering; a card that needs 0.5 s to arrive needs that much more on top of it. Take
   the figure from the type file you are building against (`types/launch.md` says
   1.5–3 s for a launch card's call to action, `story.md` §4 says the end card lands and
   holds 2–3 s); where it gives none, hold at least 2 s. A card still building in the
   last second is a defect.
4. **Nothing meant to be read is unreadable** — no clipped text, no text under the
   frame's own floor, nothing covered at a seam.
5. **The delivered file is real, and carries the sound that was resolved.** On the
   rendered file, not the composition:

   ```bash
   ffprobe -v error -show_entries \
     stream=codec_type,width,height,r_frame_rate,nb_frames \
     -show_entries format=duration,size -of default=nw=1 <file>
   npx hyperframes audio <file> --json      # loudness, onsets, silence
   ```

   Assert the width × height, the fps and the duration are the ones you resolved.
   Then check the sound **against the resolved sound decision, element by element**:
   *"an audio stream is present"* is not the test — a film that resolved "music +
   accents" and delivered three effects has an audio stream and is still wrong. If the
   music bed is missing because no source exists, that is a legitimate outcome, and the
   reply says so in one line with how to add one; it is never left unmentioned. In
   `quick` mode this step is what makes the mode dependable rather than merely fast.

If time pressure means skipping one of these, say so plainly in the reply rather than
shipping it silently.

## Methodical

The default when the person is present or absent-but-unspeeded, when the film is going
public, or when quality matters more than the clock.

1. Read the files `SKILL.md` §1 lists for planning — the type file, `spec.md`, this
   skill's `preflight.md`, `adapt.md` and `complexity.md` — and add `story.md` and
   `look.md` when you reach the storyline and the look. §1 is the only read list.
2. Write the storylines. Stop once for the pick (unless samples was `none`).
3. Write `SPEC.md` — the shipped template's `GOAL:`, `OUTPUT:`, `TIME:`, `LOOK:`,
   `OBJECTS:`, `MOTION:`, `SHOTS:`, `BANNED:` and `QA:`, plus this skill's `RHYTHM:`.
4. Fit the `RHYTHM:` profile to the runtime if the two disagree (`adapt.md`).
5. Run Gate 2 (shots differ; something new every 2–4 s; hero ≥ 40%).
6. Build, at the resolved complexity.
7. `npx hyperframes check --json`. Fix every error; weigh every warning. Add
   `--at-transitions` when the film has wipes, crossfades or cuts between worlds, so
   every seam is sampled mid-flight.
8. `npx hyperframes snapshot --review` and **open all three sheets** — beats, seams,
   phone width. The phone sheet, not the contact sheet, is the readability instrument.
9. **Compare against an outside target once.** `snapshot --against <ref.mp4>` the beat
   strip against the person's reference film, the brand's own ads, or a preset's
   `frame-showcase.html`. This is the one step that can fail a film its author thinks is
   fine.
10. Run the pixel checks in `iterate.md`, ranked P0/P1/P2.
11. **Fresh eyes**, when the host can start a sub-agent: hand it only the storyboard
    and the three sheets and ask for P0 and P1 lines (`review.md` §3). It never sees
    the code, so it reads the film the way a viewer does. Keep the editing yourself.
12. Fix every P0 and the P1s worth their time. Text first, then timing, then detail.
13. Re-check what you changed and **snapshot only what changed, once** — a second full
    pass only when a P0 is still open (`$HF/references/review.md`).
14. Verify the delivered file (floor item 5), write `REVIEW.md`, and stop at the
    preview.

## Quick

The default when the person asked for speed, for a placeholder, for a proof of
concept, or for something to look at now. It still asks the eight questions as **one**
batch with the recommended defaults pre-filled — it drops the *review* rigour, not the
front end.

1. Read the type file and `spec.md` (the planning list in `SKILL.md` §1). Skip
   `story.md`'s storyline step — take the recommended option and name it.
2. Write a **short `SPEC.md`**: the shipped template's `GOAL:`, `OUTPUT:`, `TIME:`,
   `LOOK:`, `SHOTS:`, `BANNED:` and `QA:`, plus this skill's `RHYTHM:`. Skip
   `OBJECTS:` and `MOTION:`. Keep `QA:` even here: it is the shipped template's field
   and it is one line — the frames you will look at, which in quick mode is the contact
   sheet.
3. Build at the resolved complexity.
4. `npx hyperframes check`. Fix **every error, and every warning that breaks the floor**
   — `first_frame_empty`, a blank end-card tail, `line_unread` and `text_below_floor`
   arrive as *warnings*, not errors, and they are floor violations. Then **re-run it**:
   a fix that breaks the contract otherwise ships unnoticed.
5. `npx hyperframes snapshot` — **the contact sheet, not the review set** — and look
   at it as a grid. **Then take one still per scene** and confirm on each that the
   **exact words `SPEC.md` gives that scene** are on it — not "some text":

   ```bash
   # --at is ROOT-TIMELINE (absolute) seconds. A scene's middle is
   # its host's data-start + half its data-duration — NOT its local midpoint.
   npx hyperframes snapshot --at 0.85,2.55,5.0     # one absolute time per scene
   ```

   `check` cannot see a clip that missed its own scene's local clock
   (`iterate.md`, the timed-clip check), and a grid of five can skip a scene entirely.
   A scene missing its words is a mounting bug, not a timing tweak.
6. Fix anything that breaks the floor, plus anything visibly wrong in the grid or on
   those per-scene stills.
7. Render if asked, then **verify the delivered file** — floor item 5: the right
   width × height and fps, the duration, the sound you resolved **element by element**
   (a film that resolved "music + accents" and delivered only effects fails here), and
   when the mix has music or voice, `audio --json`'s integrated loudness against
   `sound.md`'s −16…−14 LUFS. No `REVIEW.md`; put the two-line note in the reply instead.

**What quick drops:** the storyline stop, the review sheets, `--at-transitions`,
`REVIEW.md`, the fresh-eyes lane, the per-shot pixel pass, and a second full snapshot
after fixes (re-shooting the one scene you changed is part of step 6, not a second pass).

**What quick never drops:** the floor above, the `SPEC.md` (with `RHYTHM:` and `QA:`),
and the shots actually differing. A quick film with one shot repeated is not quick, it
is unfinished.

## Choosing it well

- The person is present and nothing says "fast" → `methodical`. **The absent person with
  no speed stated is also `methodical`**: a no-stops run has no deadline, and its floor
  is cheap. `quick` is a stated need, not a convenience.
- The person says "quick", "fast", "a draft", "just something to look at", "I need it
  now" → `quick`.
- The person says "make it beautiful", "this is going in front of investors", "our
  launch", "take your time" → `methodical`.
- **A stated time pressure with a complex ask** — the person's own wording for
  "a very complex film, output fast" — is `quick` mode at `high` complexity. Build
  the hard thing, skip the review rigour, and say which checks you did not run.
- **A film nobody will review** — an internal placeholder, a wireframe — is `quick`
  regardless of complexity.
- Anything going public without the person available to approve: `methodical`, or at
  minimum run methodical steps 7–10 and say that the fresh-eyes pass did not run.

## Say what you skipped

Every mode difference is reportable. In the reply, one line:

```text
mode: quick — built at high complexity; check passed, contact sheet looked at;
skipped the seam sweep, REVIEW.md and the fresh-eyes pass.
```

That sentence is what makes a fast film dependable instead of merely fast.
