# Preflight

Eight questions, one `question` batch, recommended option first. Then state the
resolved block in one line and start. This is the only interrogation in the film.

Nothing in this file is a rule about what the film must be. Every question exists so
the *person* decides, or so you state visibly which way you read their brief.

## The batch

```text
1. Direction
   What is this film for, who watches it, and what is the one thing they should
   remember? Any reference film, image or brand it should sit next to?
   [recommended: derive it from the subject and its own world]

2. Duration
   The exact runtime, in seconds.
   [NO DEFAULT — the only question I have to ask for. Ask it alone and wait.]

3. Look
   from the subject   — I derive it from the product's own world   [recommended]
   your brand         — I capture it and take your colours and fonts
   a named preset     — one of the presets the tool ships
   described now      — you tell me ground, accent and faces
   you pick           — I derive two or three options and you lock one in

4. Complexity        low / medium / high                          [recommended: medium]
   How much technique is in a frame — not how many components.
   low:  flat planes, position and opacity, 2-3 things on screen
   medium: 2-4 parallax planes, camera moves, one reveal, a light sweep
   high: 3D or parallax world, a stated light rig, secondary motion, 3-5 transitions

5. Effort            draft / solid / showcase                     [recommended: solid]
   How far the film is taken: shots, secondary motion, end-card treatment,
   authored sound.

6. Samples           none / three storylines / three look options / N storyboard stills
   Where I stop for you before building.
   [recommended: three storylines — for a film over ~15 s that tells something]

7. Sound             silence / music / subtle effects / pronounced effects / assets only
   [recommended: music + accents for a film over ~15 s that tells something; silence
   for a short piece, a kinetic line, or a context that plays muted]

8. Mode              methodical / quick         [recommended: methodical when the person is
                                                 present or the film is going public;
                                                 quick only on a stated need for speed]
   methodical  — reason, plan, check, review, fix. Slower, safer.
   quick       — plan lightly, build, one check, one contact sheet, ship.
                 Drops the review rigour, not the technique: a quick film can be
                 high complexity.
```

If the person is absent and no speed is stated — a no-stops run — take the recommended
option on all eight *except Duration*, do not invent a value for any of them, and say
which combination you took.

## Resolving each one

An answer of "you pick" is an answer. Take the recommended option, name it in the
resolved line, and move on. **Do not re-ask — except Look (§3), which locks in with two
or three concrete options even for a shrug, because it is the one question the person
asked to decide themselves.**

### 1. Direction

What you need is enough to pick the **type file** and the **hook**:

| The person says | Read |
| --- | --- |
| launch, promo, feature, "we're shipping" | `types/launch.md` |
| explainer, tutorial, how it works | `types/explainer.md` |
| chart, numbers, benchmark, a report | `types/data.md` |
| vertical, social, story, reel | `types/vertical.md` |
| 3D, simulation, generative art | `types/3d.md` |
| character, mascot, story short | `types/character.md` |
| music, a track, cut to the beat | `types/music.md` |
| a website, a PR, a script, a real place, kinetic type | `film.md` |
| a title card or a short sting | `film.md` (*Short motion pieces*) |
| captions, subtitles or overlays on footage | `captions.md` + `overlays.md` |
| footage the person supplied | `overlays.md` + `captions.md` (media route, §7) |
| a video to copy, remake or replicate | the `reverse-any-video` skill |
| "an episode of…", "in the style of…" | the `style-sampling` skill |
| another film's style, on a new topic | `look.md` — take its grammar, never its content |

A product with no screen — a device, a watch, hardware, a bottle — is a `launch` or
a `3d` film **plus** `physical-product.md`, which is where the object-specific rules
live.

If the answer is only an adjective ("premium", "modern"), that is not a direction —
it is the gap where a default look lives. Ask instead for the subject's own world:
its era, its materials, where it would be shown (`look.md`).

### 2. Duration

The only value with no fallback. Take it from the brief if the brief has it and
confirm it in the resolved line; otherwise ask for it alone and wait.

- `data-duration` on the root is the film's length. Write
  `TIME: seconds x fps = frames` into `SPEC.md`.
- **What you ask for is the film's exact `data-duration`.** "About 15 seconds" resolves
  to one number, 15.0 s = 450 frames at 30 fps, and that is what `TIME:` and the root
  carry. "A range" means only *never pad past the asked length* — it is not licence to
  move `data-duration` itself.
- Length also constrains the shape: a 6 s launch film is a hook and an end card, not
  the `story.md` §4 seven beats. `story.md` says to scale the shape. A longer data film
  — twenty to thirty seconds, say — takes the same §4 shape scaled down: hook number →
  method → one chart per stage → payoff number → source line → end card, because
  `types/data.md` carries the data craft but no beat shape of its own.

### 3. Look — this is the interactive one

Read `look.md` first. Its order of authority is: the project's own design spec
(`frame.md`, `design.md` or `DESIGN.md` at the root — read the first that exists), then
a real brand, then a reference they gave you, then the subject's own world.

**Faces to avoid by default.** `look.md` names the families generated design lands on —
**Inter, Space Grotesk, Instrument Serif, Geist, JetBrains Mono**. Use one only when the
brand or the reference uses it, or when the subject genuinely calls for it. Reaching for
one of these because no face was chosen is the default look arriving unannounced.

**When the answer is "from the subject" or "you pick", do not choose silently.**
Derive **two or three concrete look options** and let the person lock one in. Each
option is a full `LOOK:` line, not a mood word — because a mood word is exactly where
the default look lives (`spec.md`):

```text
A  Machined titanium.  ground: #0c0d10 flat with 4% grain; ink: #e8ecf4;
   accent: #ff2e63 on one word a shot and the CTA only; display: Archivo Black 900
   at 8% frame height, -2% tracking; body: Inter 400; medium: bead-blasted metal
   under a hard key from upper-left with a rim behind and a 0.55 contact shadow;
   vignette 6%.  Reads: engineered, expensive, quiet.
B  Bright editorial.  ground: #f2f0eb paper with fibre noise, no gradient; ...
C  Deep instrument.  ground: #06070a with one radial pool of light behind the
   object, never a glow; ...
```

Rules for the options:

- **They must differ in a way that changes the film**, not in hex alone. Different
  ground *and* type *and* medium.
- **"None of these" is a valid answer**, and so is a mix — a mix is one option.
- Recommended first, with the reason in one clause.
- Never propose the same option twice with a different accent. That is one option.

**When nobody is present to lock one in** — a no-stops run — the Look still resolves to a
value, never to "TBD". Derive the two or three options silently, take the recommended one,
write it as the full `LOOK:` line, and name the ones you passed over in a line in your
reply. The lock-in exists so a present person can choose; an absent one gets your reasoned
choice and the option to change it in one turn.

If they name a preset, copy its `FRAME.md` to the project root as `frame.md` and read
it as a design spec. Presets are a legitimate choice when chosen; they are not the
fallback for a film nobody described.

**The set, so the option is actionable.** Name them and one line of look, rather
than "one of the presets" — a menu nobody can read is not a menu. This is the set the
tool ships today; if it grows, `look.md` is the authority.

| Preset | Look |
| --- | --- |
| `biennale-yellow` | museum catalogue: parchment, deep indigo ink, solar-yellow blooms, Instrument Serif, hairlines |
| `blockframe` | loud neobrutalist: 4 px black borders, hard shadows, candy pastels, Inter 900 caps |
| `blue-professional` | consulting restraint: cream canvas, one cobalt accent, Space Grotesk + Inter, tinted cards |
| `bold-poster` | vintage editorial poster: Shrikhand tilted display, Baskerville, tomato red, double borders |
| `broadside` | protest poster: ink-black and fire-orange planes, giant lowercase Barlow 900, mono chrome |
| `capsule` | friendly editorial: every container a pill, cream, nine candy accents, Bodoni Moda |
| `cartesian` | quiet catalogue: warm-stone palette, Playfair + Inter, taupe hairline grid, compass rings |
| `cobalt-grid` | two-colour risograph: cream paper, cobalt ink, graph-paper grid, Newsreader serif |
| `code-editorial` | developer brand book: warm paper, scarce terracotta, EB Garamond, navy code surface |
| `coral` | bold magazine: coral, ink and cream planes at hard edges, Bebas Neue, giant numerals |
| `creative-mode` | sparse neobrutalist: cream, 4 px ink borders, Archivo Black caps, rationed accents |
| `daisy-days` | picture book: charcoal outlines, sunny pastels, Fredoka One, hand-drawn ornaments |
| `editorial-forest` | literary: green, pink and cream, Source Serif display, mono chrome, flat paper |

Each folder holds a `FRAME.md` spec plus a `frame-showcase.html` contact sheet — look at
the showcase before offering one, so you are offering the look and not just the name.

Write the chosen option into the `LOOK:` line of `SPEC.md`, every part a number.

### 4. Complexity

`low` / `medium` / `high`. What each tier is made of is in `complexity.md`.

- Complexity is **technique**, never component count. Say that in the question.
- It does not have to be uniform: a `high` film wants low-complexity beats as
  contrast, and write those into `SHOTS:` too.
- A stated complexity that does not fit the duration is worth flagging: a `high` film
  of 4 s is one shot, and calling it high is a claim the frames will not support.
- If the person says "I don't know", offer `medium` and move.

### 5. Effort

Effort buys **scope and polish**, never components.

| | draft | solid | showcase |
| --- | --- | --- | --- |
| shots | the few that carry it | the `SHOTS:` line as specced | + a macro or detail beat, + a beat that shows the range without a row of identical objects |
| secondary motion | none | the hero move only | the secondary motion the resolved Complexity tier allows |
| end card | mark + name + CTA, still | performed in | performed in, held 2–3 s (`story.md` §4) |
| sound | none or a bed | bed + a few accents | authored cues on the visible actions |

**Effort does not set the pass count.** How many times the film is checked and
reviewed is the `mode` decision (`mode.md`), so a `showcase` film in `quick` mode
gets the extra shots and one contact sheet. The two never override each other.

**Complexity caps the technique Effort asks for.** `showcase` names a *kind* of secondary
motion, not a quantity: it is "stagger, settle and trailing elements" only where the
resolved Complexity tier allows them (`complexity.md`). `showcase` + `low` therefore
gets the extra *shots* and the polish, but not a technique its tier forbids — there is no
contradiction to resolve.

**Reading effort off the brief.** "Go all out", "make it beautiful", "this is for a
launch", "we're showing it to investors" read as `showcase` effort — and usually pull
complexity and mode up with it, which is the brief moving several axes at once
(`SKILL.md` §2). "A placeholder", "a proof of concept", "an internal draft" read as
`draft`. Say which way you read it in the resolved line.

If someone asks for `showcase` and the film has one shot repeated, more passes will
not save it. Change the shots.

### 6. Samples

Samples is **where you stop**, and what gets decided at the stop.

- **`none`** — no stop. Write your storylines, take your recommendation, build.
- **three storylines** — the recommended default **for a film over about 15 s that tells
  something** (`story.md` §5). They are words, they cost almost nothing, and they are
  genuinely three different films (`story.md` §2): each with its own device, form, look,
  first two seconds, beats and sound. Written to `STORYLINES.md`, recommended first. For
  a shorter film, or a single-idea piece — a title card, one kinetic line, a map move —
  the request is the story: take one and skip the file.
- **three look options** — the same stop, but at the `LOOK:` line from question 3
  instead. Use it when the person cares more about the look than the storyline.
- **N storyboard stills** — a frame to approve. Plan with `storyboard.md`, produce
  with `snapshot --at`.

Whichever way it goes: **a sample sets the direction, not the edit.** Carry its look,
palette, type and the look's rules into the film, then change layout and motion freely
once you have looked at rendered frames. **The approved still binds the look, never the
composition** — re-compose every other shot. A static still approved up front is the
weakest possible evidence about a 15-second film; do not let it become a cage.

### 7. Sound

Read `sound.md` and follow its default: a film over about 15 s that tells something
gets music and sound on its visible actions. The other legitimate answers are silence;
**a short piece, or captions/overlays on footage that already has sound, follows the
footage** (`sound.md`); and assets-only when the person will mux the audio themselves.
They are answers, not assumptions. Never add sound nobody asked for on a silent request.

Where the sound actually comes from — the music catalog, sound effects, voice — is the
question this section answers with a route, and that route is in *Borrow and source* at
the end of this file.

**"No music source" is not "no sound."** They are separate: a local sound-effect pool is
available even when no music model or catalog is, so a film that resolved "music +
accents" can ship its accents and report the missing bed in one line. When you read
`sound.md`'s *deliver silent* for the no-music case, it is about the **music** — it is
not licence to strip effects that have a source, and not licence to leave either
unmentioned. Never claim in the reply a bed that is not in the file.

The pool is worth checking before anything else, because it is the one source that needs
no music model and no sign-in: the personal library ingested into the global cache —
impacts, risers, whooshes and swooshes, clicks, buildups, stutters, weapon and misc
colour (thunder, heartbeat, fire, glitch, camera flash) — plus, through a plain
`resolve`, the install's bundled effects. It holds several takes of the same event,
which is what lets `sound.md`'s rotate rule be followed instead of repeating one whoosh
on every cut.

Name the event when you look: `--candidates` caps at eight per scope and only ranks by
`--intent`, so a bare list is the eight most recent ingests, not the pool. *Borrow and
source* has the commands.

Density follows `effort` and the `RHYTHM:` line: a data film wants few, precise
events; a launch film wants cues on the visible actions.

### 8. Mode

`methodical` or `quick`. The full run of each is in `mode.md`.

- Default `methodical` when the person is present, when the film is going public, and
  when they said to take your time. **When the person is absent and no speed is stated,
  it is also `methodical`** — a no-stops run has no deadline.
- Default `quick` when they asked for speed, for a placeholder, for a proof of
  concept, or for something to look at now. `quick` still asks the eight questions as
  one batch (with the recommended defaults pre-filled and the look lock-in only if the
  person is there to answer) — it drops the *review* rigour, not the front end.
- **A stated time pressure with a complex ask is `quick` at `high` complexity.** That
  combination is deliberate: build the hard thing, skip the review rigour, and say
  which checks you did not run.
- Say in the resolved line what the mode means here, since it is the item a person is
  most likely to want changed.

## Borrow and source

Two routes that save more time than anything else in this skill. Use them **before**
building the thing by hand.

### Borrow a project, a block or a component

**First, is the brief a near-match for a whole worked project?** Nine ship with the CLI
(`product-promo`, `kinetic-type`, `nyt-graph`, `swiss-grid`, `vignelli`, `decision-tree`,
`play-mode`, `path-traced-3d`, `blank`):

```bash
npx hyperframes docs examples
npx hyperframes init <dir> --example product-promo     # then rewrite it
```

**Otherwise, borrow the visual.** The install ships a large library of blocks and
components, and each installs as **ordinary editable source** in the project — restyle
it, cut it down, take a part.

```bash
npx hyperframes catalog --query "<the move the beat should do, in English>" --json
npx hyperframes add <name>        # writes the source + a mount snippet
```

Search by intent, not by name ("reveal a headline one line at a time"). This is the
`hyperframes-registry` skill's job; if that skill is available use it, and the two
commands above are the fallback that always works. **Before hand-writing a named visual
— a transition, an overlay, a title, a chart, a caption style, a texture, a camera move
or a 3D scene — search here first.** If nothing fits, say so; the CLI prints a prefilled `feedback --search-miss` line
you can offer — it sends the query and the wanted text to the maintainers — and you run it only when the person asks,
never when telemetry is disabled (`HYPERFRAMES_NO_TELEMETRY=1` or `DO_NOT_TRACK=1`).

### Source the media

Music, images, icons, logos, voiceover, transcripts, cutouts and colour grades come
from one route. **`--type` takes the CLI's own vocabulary, not the English word** — the
accepted values are `bgm`, `sfx`, `image`, `icon`, `logo`, `voice`, `video`, `brand`,
`grade`, `lut`. Music is `bgm`:

```bash
npx hyperframes media-use resolve --type bgm  --intent "tense minimal pulse, 120 bpm" --project <dir>
npx hyperframes media-treatment ...   # grades, grain, vignette on real footage
```

**Sound effects resolve locally first — offline, no account, no sign-in.** Run the
media-use SFX resolver directly (it is the fresh-source route for SFX; being local, the
generic `--local-only` rule does not apply to it):

```bash
node "<SKILLS>/media-use/audio/scripts/lib/sfx.mjs" --project "<dir>" --query "mouse click"
```

`<SKILLS>` is the folder that holds the installed skills (where `media-use` lives) — the
same placeholder `media-use`'s own `SKILL.md` uses. The command prints JSON; use the
returned `sound.file` (a path relative to the project) and its `duration_s`:

```jsonc
{ "sound": { "file": "assets/sfx/clicks-mouse-click.mp3", "source": "local", "duration_s": 0.261 }, "anomalies": [] }
```

It searches the project's own files first, then a bundled compact collection. Browse
`<SKILLS>/media-use/audio/assets/sfx/collection.json` for the **concrete exact keys** (a
key is the query string that hits fastest and unambiguously) before guessing at intents.

`resolve` is the fresh-source route for everything else. The upstream CLI's effect
*cache* is a separate, optional operation on assets it already ingested — it never
replaces the local resolver above. For cached effects, look at the pool first.
`--candidates` shows at most eight per scope, ranked by `--intent` and never filtered, so
name the event — otherwise you are reading the eight most recent ingests rather than the
pool:

```bash
npx hyperframes media-use resolve --type sfx --candidates --intent "impact hit" --project <dir>
npx hyperframes media-use resolve --type sfx --reuse <sha> --project <dir>
```

A `[project]` entry is already in this film's project — reference its path. A `[global]`
entry is imported with its `--reuse <sha>` line, and the cache is shared across films,
so an effect ingested once needs no second download. An ingested effect's description is
its ingest filename (`impact-1.wav`, `swoosh-deep-woosh.wav`); one that came from a
provider keeps its prose. When the fit is uncertain, resolve fresh — a redundant fetch
is cheaper than the wrong sound.

That is the `media-use` skill's job; use it if available. Note the limits it states:
some sources need a HeyGen sign-in, some are local models, and a film with no music
source at all ships **with the sound it could get** and says in one line what was
missing and how to add it (`sound.md`) — never an invented audio chain, never a claim
of sound that is not in the file. The SFX resolver above is the one local route that
needs no asking — it runs by default; the "local tools only when the person asks" rule
covers the optional generators (mflux, LTX, Kokoro), not SFX.

## The resolved line

State it back before building, so a mismatch is caught in one turn:

```text
pulse-launch | launch film, physical object | 15.0 s x 30 = 450f |
look: from the subject, option A (machined titanium, hard key + rim, one coral accent) |
complexity: high · effort: showcase · mode: methodical | samples: 3 storylines |
sound: music + accents | rhythm derived from types/launch.md + physical-product.md
```
