---
name: hyperframes-designer
description: "Read first alongside hyperframes (render contract) to direct film/video: launch ads, product/object films, explainers, benchmark/chart stories, kinetic type, music-led cuts, title cards, vertical cuts, video rebuilds. Owns the eight-question preflight (direction, duration, look, complexity, effort, samples, sound, mode), brief-led pacing and look (not house style), the object-film path, and the story → SPEC → build → review → render loop at mode-appropriate rigour."
---

# HyperFrames Designer

Direct a film, then build it in HyperFrames.

The tool ships its own authoritative skill and reference set. **This skill is the
director on top of it**: it settles what the film is, derives its pace and its look
from the brief rather than from a house style, and routes you to the tool's own
documentation at the moment you reach it.

## 0. Nothing here is a creative decision

Every number, palette, pace, form, shot and structure in this skill is a **starting
point that the brief, the brand, the person's reference or the subject's own world
can override.** Nothing in it is mandatory.

Read the defaults as "here is where an undirected film lands, and here is what to do
instead" — not as "this is what the film must be". The tool's own `spec.md` phrases
its bans the same way: banned *unless* the brand's own material or the person's
reference uses it, and then only as they use it.

Two rules follow, and they are the point of this section:

- **Never make a creative decision because this skill lists it.** Take it from the
  brief, the subject, the brand or the reference. Cite which one in `SPEC.md`.
- **Notice the tool's defaults; do not arrive at them by accident.** A dark ground with
  one accent, a fade-and-slide entrance, three cards in a row, a glow — those are what
  an undirected film produces. Any of them is a legitimate choice when the subject or
  the brand calls for it and you say that you chose it. It is the *un-noticed* one that
  is the problem.

If you take a default on purpose, say so in the reply — and in `REVIEW.md` in
methodical mode, where there is one. If you deviate from something in here on purpose,
say that too. Silent choices are the problem; either kind of choice is fine when it is
named.

### When two instructions disagree

Resolve in this order and take the first that speaks:

1. What the person asked for in this conversation.
2. Their brand, their reference, or the project's own design spec.
3. The shipped HyperFrames docs — the contract in `$HF/SKILL.md`, and the craft in
   `$HF/references/`.
4. This skill's `references/`.
5. The summary lines in this file.
6. Any system or tool default.

**More specific beats more general.** A line in `SHOTS:` beats a tier in
`complexity.md`; a written `LOOK:` line beats the look menu in `preflight.md`; a
time from the brief beats a range in `adapt.md`. Nothing in this skill outranks the
person or the tool's own contract.

**The domains are split, so the ladder rarely has to fire.** The shipped docs own
*contract and craft* — tags, durations, timelines, the SPEC and REVIEW templates, the
per-type notes, the look and motion rules. **This skill owns *process, direction and
pacing*** — the preflight, complexity/effort/mode, the rhythm fit, the object-film path
and the floor. The shipped `hyperframes` skill states the same build loop without the
preflight; where the two describe the *same* step, this file's gates add to it, and the
contract inside it still wins on any contract question. Read both as one loop, not two.

## 1. Where the truth lives

```bash
# <SKILLS> is the folder that holds the loaded skill folders, so this designer is
# "<SKILLS>/hyperframes-designer" and the bundled `hyperframes` sibling is "$SKILLS/hyperframes".
# Read the bundled sibling first; the global CLI's copy is a fallback only when it is absent.
SKILLS="<SKILLS>"
HF="$SKILLS/hyperframes"
[ -d "$HF" ] || HF="$(npm root -g)/hyperframes/dist/skills/hyperframes"

# Every `npx hyperframes <command>` in this pack means the bundled launcher below, run from
# the person's project — never a bare `npx hyperframes` in the project:
node "$SKILLS/hyperframes/scripts/plugin-cli.mjs" <command>
```

**The bundled siblings are this fork's source of truth.** `$HF/…` below resolves to the
`hyperframes` skill that shipped beside this designer — the copy validated with these
instructions — not the global install. Only when there is no bundled sibling (a CLI-only install,
such as `npx`-only) read the global CLI's copy at
`$(npm root -g)/hyperframes/dist/skills/hyperframes`; the paths are the same either way.

**One invocation convention.** Every `npx hyperframes <command>` here and in the sibling
skills means the launcher above, run in the person's project
([rules]($HF/references/plugin-installation.md)): never a bare `npx hyperframes` in the
project, and never a project's own scripts or wrappers.

**This pack owns its updates and its CLI release.** These eight skills and the launcher are
receipt-managed by the SuperReels pack installer, which carries the tested HyperFrames CLI
release the pack is validated against and pins it in the launcher (`hyperframes@0.9.72`). The
launcher selects that pinned release by default. Update the skills by re-running the pack
installer; never `npx hyperframes skills update` to replace or update these forked copies, and
do not let the official CLI's skill updater overwrite them. To leave the pinned release for a
single run, pass `--cli-version latest` (or an exact newer version) on the launcher.

| Read | For |
| --- | --- |
| `$HF/SKILL.md` | **First, always.** The render contract, the per-type read table, and the tool's own work loop — the same loop `§4` walks with this skill's gates added. |
| `$HF/references/story.md` | The one thing; storylines; beats; worlds; §4 shapes to scale; §8 tells of a generated film. |
| `$HF/references/spec.md` | The `SPEC.md` template; adjectives into numbers; **BANNED by default**. |
| `$HF/references/look.md` | Where the look comes from (design spec, brand, reference, the subject's own world); presets; video facts. |
| `$HF/references/types/<type>.md` | The craft of this kind and its tells. Types: `launch`, `explainer`, `data`, `vertical`, `3d`, `character`, `music`. For the beat *shape*, `story.md` §4, scaled. |
| `$HF/references/film.md` | Films from a source: a website, a PR, a script, a real place, a track, and **short motion pieces** (kinetic type, count-ups, line draw-ons). |
| `$HF/references/motion.md` | Eases by role, hold and stagger numbers, rhythm, transitions with a cause, common faults. |
| `$HF/references/format.md`, `runtimes.md` | Project shape, scenes, attributes, variables, fonts, media, lint; GSAP facts. |
| `$HF/references/review.md` | The review pass, P0/P1/P2, `REVIEW.md`, and the fresh-eyes lane. |
| `$HF/references/sound.md` | Music and effects defaults, levels. |
| `$HF/references/captions.md`, `overlays.md` | Caption groups and timing; cards over footage. The route for captions, overlays and supplied footage. |
| `$HF/assets/frame-presets/` | The preset looks: each folder a `FRAME.md` spec, a `frame-showcase.html` contact sheet, and a copy-ready `caption-skin.html`. |
| `$HF/scripts/locate.mjs`, `bake-basemap.mjs` | Pinning a point in an image; baking a map camera move. |

`npx hyperframes docs <topic>` is the fastest route to the inline topics — composition
format, attributes, GSAP, rendering, audio, transcription, motion blur, examples,
troubleshooting. **Run `npx hyperframes docs` for the current list** rather than
trusting a list here; it grows. Everything else is a file above.

| Sibling skill | Reach it by | For |
| --- | --- | --- |
| `hyperframes-registry` | `npx hyperframes catalog` → `add` | the blocks and components library, installed as editable source (`catalog --json` reports the current count). Search before hand-building a named visual. |
| `media-use` | `npx hyperframes media-use …`, `npx hyperframes media-treatment …` | music, sound effects, images, icons, logos, voiceover, transcripts, cutouts, colour grades. Doc at the bundled `$SKILLS/media-use/SKILL.md` (global fallback below `$(npm root -g)/hyperframes/dist/skills/`). |
| `hyperframes-cli` | `npx hyperframes <cmd> --help`, `npx hyperframes docs <topic>` | every command, its flags, its JSON, and recovery from a failure. Doc at the bundled `$SKILLS/hyperframes-cli/SKILL.md` (global fallback below `$(npm root -g)/hyperframes/dist/skills/`). |
| `reverse-any-video` | `npx hyperframes reverse start` | a video to rebuild as an editable project, checked against the original frame by frame. Needs a HeyGen sign-in. |
| `style-sampling` | `npx hyperframes templates pull <slug>` | a new episode in a proven style (collage explainer, finance explainer, 3D brand, …). The slug comes from the skill; Pro templates. |

**How to reach these, stated plainly.** A *skill name* is only resolvable if your
harness loaded that skill — it is not a file path and not a command. So each row gives a
command (or a path) that works regardless, and the skill, where installed, is the richer
wrapper around the same thing. **Never cite a sibling by name alone.**

`hyperframes`, `hyperframes-cli` and `media-use` also ship inside the official npm
package. The registry, reverse-video and style-sampling skills are included in this
forked bundle but are maintained here by the pack installer, not by the official CLI.
Do not use the official CLI's skill updater to replace or update these forked copies.

Optional upstream skills `figma`, `slideshow`, and `remotion-to-hyperframes` are not
included in this bundle. Install them separately from their official source if needed;
their references are not required for the workflows in this pack.

**Scaffoldable starting points.** The CLI ships worked projects, listed by
`npx hyperframes docs examples`:

```bash
npx hyperframes docs examples            # the list
npx hyperframes init <dir> --example product-promo
```

`product-promo` is the one to reach for on a multi-scene product showcase,
`kinetic-type` on a type-led promo, `nyt-graph` on a print-editorial chart — scaffold it
and rewrite it, rather than starting from an empty stage. Only `blank` is documented to
work offline; the rest may need the network.

**Read on demand, in the gate that needs it.** Reading the whole set up front is how
the picture gets crowded out — it is the failure mode this skill exists to prevent,
and a reference set is as capable of causing it as a policy section.

- **Planning:** `types/<type>.md`, `spec.md`, then this skill's `preflight.md`,
  `adapt.md` and `complexity.md`. Add `story.md` and `look.md` at the moment the
  storyline or the look is actually being chosen; `film.md` for kinetic type, a track
  or a source; `3d.md` only if the film builds an object.
- **Building:** `format.md` and `runtimes.md`, then nothing until review.
- **Review:** `review.md`, then this skill's `iterate.md` and `mode.md`. Add
  `motion.md` when a fault needs naming.
- **Sound:** `sound.md`, at the point sound is actually being made.
- **Object films:** `physical-product.md`, at planning, whenever the subject has no
  screen.
- **Captions, overlays, supplied footage:** `captions.md` + `overlays.md`; get the
  footage or the audio from the media route in `preflight.md` §7.
- **Presets and caption skins:** `$HF/assets/frame-presets/`. A preset is a *look* only
  when the person names one — never the fallback for a film without a brand. But every
  preset also carries a copy-ready `caption-skin.html` (documented token contract,
  reserved holes) and a `frame-showcase.html` contact sheet, so reach here whenever the
  film needs a caption style or a look to compare frames against. Read them, never mount
  them.
- **Handoff:** `handoff.md`, at the end, when the film is being published.
- **Technique references:** use the official CLI's current `npx hyperframes docs examples`
  and examples list for implementation examples. This pack intentionally omits local
  showcase projects.
- **Contract questions this skill does not answer:** use the official shipped docs and
  `npx hyperframes docs <topic>` as the authority. This pack omits the private research
  archive; do not infer missing contract details from this director skill.

## 2. Preflight

Ask **all eight in one `question` batch**, recommended option first, then state the
resolved block in one line and begin. Do not ask again later in the film.

**If they asked for no stops, asked for the file, or said to just build it:** skip
the batch and take the **recommended** option for all eight — except Duration, which
you must have from the brief to build at all. State the resolved line, build it, and
name the ones where you did not take the recommended option.

| # | Question | Recommended default | What it changes |
| - | -------- | ------------------- | --------------- |
| 1 | **Direction** — what it is for, the one thing the viewer should remember, any reference film or image, whose brand if any | derive from the subject and its world | the type file, the hook, the beats, the worlds |
| 2 | **Duration** — the exact runtime | **none — the only question with no default** | `data-duration`, frame count, every beat share |
| 3 | **Look** — from the subject / their brand / a named preset / described now | from the subject, offered as two or three concrete `LOOK:` options | the `LOOK:` line in `SPEC.md` |
| 4 | **Complexity** — `low` / `medium` / `high` | `medium` | how much technique is in a frame, never how many components |
| 5 | **Effort** — `draft` / `solid` / `showcase` | `solid` | shots, secondary motion, end-card treatment, sound density |
| 6 | **Samples** — none / three storylines / three look options / N storyboard stills | three storylines | whether there is a stop, and what gets decided at it |
| 7 | **Sound** — silence / music / subtle effects / pronounced effects / assets only | music + accents for a film over ~15 s that tells something; silence otherwise | which path through `sound.md` |
| 8 | **Mode** — `methodical` / `quick` | `methodical` when the person is present or the film is going public; `quick` only on a stated need for speed | how much thinking, checking and reviewing the film gets |

**Every question has a recommended default except Duration.** "You pick" resolves to
that default, never to an invented value. If nobody is present and no speed is stated —
a no-stops run — take the recommended option for all eight, say so in the resolved
line, and build.

- **Duration is the only one that cannot be defaulted.** If it is missing from the
  brief and from the answers, ask for it alone and wait.
- **Complexity and Effort and Mode are three different axes**, not one dial:

  | | what it governs | low end | high end |
  | - | --------------- | ------- | -------- |
  | Complexity | how much technique is in a frame | flat planes, position and opacity | 3D rigs, parallax worlds, materials, secondary motion |
  | Effort | how far the film is taken | one idea, minimal polish | more shots, performed end card, authored sound |
  | Mode | how much process it gets | one check, ship | reason, plan, check, review, fix |

  The three axes are independent: **Effort sets what the film contains, Mode sets how
  much it is checked, Complexity sets how much technique is in a frame.** None of them
  overrides another. A `showcase` + `quick` film gets the extra shots and one contact
  sheet. A `draft` + `methodical` film is one thin idea, checked properly. Say which
  combination you resolved, because it is the thing a person is most likely to want
  changed.
- **The brief can move several axes at once.** "Go all out" raises complexity, effort
  and mode together; "a quick placeholder" lowers all three. A stated time pressure
  sets Mode to `quick` while Complexity stays where the scene needs it — a complex
  scene built fast is deliberate, not a mistake. Moving axes together is the *brief's*
  decision; the axes themselves still never override each other.

Full question set, recommended defaults, the look options and the direction prompt are
in `references/preflight.md`.

## 3. Adapt to the brief — do not run one pace

**This is the first thing to get right and the easiest to get wrong.** A benchmark
film and a launch ad are not the same film at different speeds. They differ in what
changes on screen, how long a frame is allowed to hold, how many things move at once,
and whether the cut or the data carries the rhythm.

Derive a **rhythm profile** in `SPEC.md` before building — cut cadence, hold lengths,
motion density, camera speed, type behaviour, transition mix, sound density — from
the film's type, its information density and whether it is music-led. `references/adapt.md`
holds the starting profiles and marks each figure `(shipped)` where it is the tool's own
measured number or `(ours)` where it is this skill's analogue — an analogue is a starting
point, not a measurement.

- A benchmark, chart or data story: one number at a time, a count that runs then
  holds, charts that build in reading order, framing that holds while the data draws.
  A montage cut rate here is a **defect**, not energy.
- A launch or product film: contrast speeds — short bursts, longer holds, one hero
  move per shot, a payoff at normal speed.
- Kinetic type: 3–7 words a scene, a line held for its words, cut on the beat.
- Music-led: frames per beat from the track's own BPM, cuts on the beat, layout
  changes on the bar.

Never inherit a pace because it is the pace you used last time, and never because
this skill's examples or the last film you saw ran that way. Write the profile down,
then check the rendered frames against it. Full derivation table, per-type starting
profiles and the anti-one-pace check are in `references/adapt.md`.

## 4. The work loop

### Gate 1 — no HTML before `SPEC.md`

Read the type file for this film, then `story.md`, then `spec.md`.

- A film that tells something over about 15 s gets **storylines** (`story.md` §2) and
  the person picks one, unless they asked for the file, for no stops, or for
  `quick`. Three is the usual number and always the recommended one; `quick` takes
  your recommendation without stopping.
- The picked storyline becomes **`SPEC.md`** at the project root: every adjective as
  a number, the **`RHYTHM:`** line from §3, the `SHOTS:` line one line per shot, and
  the **`BANNED:`** line copied from `spec.md` and extended with what this film must
  not become.
- Read the `BANNED` list *before* the first scene, and again after the first render.

This gate is the difference between a film and a set of components. Skip it and you
will build a dark canvas with cards floating in it, because that is where an
undirected film always lands.

### Gate 2 — one shot per beat

Walk the `SHOTS:` line and check three things:

1. **No two adjacent shots are the same shot.** A new framing, a new world, a new
   scale or a new subject position — not the same composition with new words over
   it. A film where every beat is "object on the right, headline on the left" has one
   shot and a script.
2. **Something new every 2–4 s** (`spec.md`), adjusted by the rhythm profile — a
   data film holds longer on purpose, a montage moves faster.
3. **The hero of each shot fills at least 40% of the frame** (`spec.md`).

If a beat fails, change the shot, not the copy.

### Build

Read `format.md` and `runtimes.md` now, not earlier. One scene per sub-composition
in `compositions/`, each inside a `<template>`, host id and scene id and timeline key
matching, `fromTo` never `from`, one paused timeline per scene. Leave the look as
variables on the root so the film can be re-branded. Build at the complexity you
resolved — `references/complexity.md` says what each tier is made of.

### Gate 3 — look at your own frames before you say it is finished

`npx hyperframes check --json`, then `npx hyperframes snapshot --review`, then **open
the sheets and read them**. A passing check means not broken; it has never meant good.

Then run the pass in `references/iterate.md` at the depth `references/mode.md` asks
for. **Mode sets how much of it runs** — but a floor holds in every mode: `check`
passes, frame 0 is designed, the end card is complete when its hold begins and held
still through it, and nothing meant to be read is unreadable. For the end card's hold,
take the figure from the type file you are actually building against
(`types/launch.md` says 1.5–3 s for a launch card; `story.md` §4 says the end card
lands and holds 2–3 s); where the type file gives no figure — `types/data.md` does not
— hold it at least 2 s.

Contrast and type-size findings are **advisory**: a deliberately low-contrast legal
line or a small spec row is a legitimate choice when it is not the primary read. Say
that you kept it and why.

### Deliver

`npx hyperframes preview` for the app, `npx hyperframes render` on approval. Workspace
layout, publication and the delivery note are in `references/handoff.md`.

## 5. When the product is a physical thing

`types/launch.md` is written for products with a screen: real UI, a cursor, panels
that morph. An object with no interface — a device, a watch, a piece of hardware, a
bottle — needs the same rigour pointed somewhere else, or it degenerates into a spec
sheet of floating cards.

The path is in `references/physical-product.md`: build the object **once** as one
component with one material language, then re-stage it into genuinely different
shots — hero, macro on one machined detail, the range shown without a row of identical
objects, in context, end card. Light it from a stated key and rim.

A feature list as cards is the shape to avoid — **unless** the brand's own material or
the person's reference uses it, and then only as they use it (`$HF/references/spec.md`,
*BANNED by default*).

The shot ladder there is a menu to choose from, not a checklist to satisfy.

## 6. What keeps coming back

Read `$HF/references/spec.md` **BANNED by default**, the **tells** section of the type
file — `launch`, `explainer`, `data` and `music` have one; `3d`, `character` and
`vertical` do not — and `motion.md` **Defaults that look generated**. Between them they
already name most of what a film drifts into: a dark void with small elements floating
in it, glow and particles, a feature list as three cards, a title over a dimmed
screenshot, an invented dashboard, the logo docked in a corner, titles still drifting
after they land, every scene entering the same way.

Add every default your first render used anyway to the film's `BANNED` line and fix
it. That list is how the next film gets better.

## 7. Borrow before you build

The HyperFrames install ships a library of blocks, components and worked projects, and
they install as **ordinary editable source** in the project — change them, cut them
down, restyle them. Hand-building from an empty stage is the slow path and usually the
worse one. Borrow in this order:

1. **A whole project, when the brief is a near-match** — the CLI ships worked examples
   (`npx hyperframes docs examples`), among them `product-promo`, `kinetic-type`
   and `nyt-graph`. Scaffold one with `init --example` and rewrite it.
2. **A block or component, for a named visual** — search the registry by intent, install
   the closest item, restyle it. This is the `hyperframes-registry` skill's job; the
   commands are in `references/preflight.md`, *Borrow and source*.
3. **Hand-build** — legitimate when nothing fits, when the brief asks for something
   specific, or when a bespoke look is the point. Say which of the three you took.

## 8. Keeping the budget honest

The failure mode this skill exists to prevent is spending the film's attention on
process.

- Read references at the gate that needs them, not at the start.
- **One compliance pass, and the tool's own picture cap.** One `check`, one
  `snapshot --review`, one `REVIEW.md` in methodical mode; one `check` and one contact
  sheet in quick. Then snapshot only what you changed, and take a second full pass
  **only** if a P0 is still open (`$HF/references/review.md`). There is no third pass:
  re-running finds nothing new.
- Iterate on the picture, not on the file. A change that does not alter a frame is
  not a change.
- When the person is present, the stops are exactly what `samples` resolved to —
  `none` has none, `three storylines` and `three look options` stop once before the
  build, `N storyboard stills` stops once on the frames — plus one stop at the
  preview before the delivery render. Every other question is answered by a number in
  `SPEC.md`.
