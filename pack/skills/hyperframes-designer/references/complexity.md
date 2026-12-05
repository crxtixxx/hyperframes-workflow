# Complexity

Complexity is **how much technique is in a frame**. It is not how many components
are on it, how many panels it has, how many effects it wears, or how impressive the
file looks. Three cards animated beautifully at `high` complexity are still three
cards, and `spec.md` bans them by name.

So the tiers below list *technique*, and the rule for all three is: a frame earns its
complexity by being harder to make well, not by having more in it.

Complexity is a **ceiling and a floor for technique, not a target for content.** A
`high` film may and should contain low-complexity beats — a held title, a single
number on a ground — because a film that is dense everywhere has no shape.

## Low

Everything is honest and flat, and nothing is hidden behind effects.

- One plane. Position, opacity and scale tweens only.
- Type, CSS shapes, solid and gradient fills. No 3D, no particles, no blur beyond a
  single entrance blur.
- One move per beat, and no camera move — the composition is the shot.
- Two or three things on screen at a time.
- Bundled fonts only (`format.md`), or one downloaded face with `@font-face`.
- Timing carried by the cut and the type.

**The risk is a slideshow**, and it is the reason a `low` film often fails: with no
camera and no depth, a long hold has nothing in it. Fix it by cutting sooner and
letting the type carry it, never by adding a slow creep on the ground.

## Medium

Depth without a rig.

- Two to four planes, moving at different rates — parallax. The wrapper moves; the
  timed element does not (`motion.md`, *The right mechanism*).
- Camera moves: tween `scale` and `x`/`y` on a wrapper inside the clip. 0.3–0.6 s,
  one hero move a shot, secondary moves 50–70% as far and offset.
- One deliberate reveal — a `clip-path` or mask, a wipe, or a light sweep that
  travels once.
- Materials suggested rather than simulated: a gradient, a contact shadow, a soft
  edge highlight, a vignette (the shipped figures are small — `spec.md` uses a 6%
  vignette and a 2% grain; treat those as the scale, not a floor).
- **Three to five kinds of transition** (`motion.md`), each with a cause on screen. That
  is a film-wide figure, not a per-beat one: a `medium` film meets it with simpler
  transitions, not fewer. A film too short to carry three — a 6 s title card with two
  cuts — uses the one or two its cuts allow and says so; never pad a film to reach a
  count.
- A spring on one hero element (damping 0.7–0.85 reads premium); never on opacity or
  colour.

## High

The frame is built, not laid out. A `high` film uses the techniques its **subject
needs** — typically some of:

- A CSS-3D rig or a parallax world of four or more planes, deterministic — every
  value a function of timeline time (`types/3d.md`).
- A stated light rig: key, rim, contact shadow, floor reflection, vignette. Material
  rules rather than colour: what catches the key, what catches the rim, where the
  falloff is.
- Secondary motion: stagger across many elements, a trailing element, a settle after
  the hero move lands.
- Render-time motion blur via `data-motion-blur="on"` on the root when the piece
  moves fast, and `data-motion-blur="off"` on any subtree that carries its own
  (`motion.md`).
- Continuous motion where it belongs: an orbit at 3–5°/s, a playing surface, a
  turning world.
- Three to five kinds of transition, at most a third of seams hard cuts.
- Seeded particles, grain or halation **only when the medium calls for them** — `spec.md`
  bans them as decoration, and `look.md` says the ground and the hero should come
  from a medium rather than from effects.
- Registry blocks and primitives are fair game: `npx hyperframes catalog --json`.

Not every line above applies to every film. A `high` title card may take only the
light rig and the secondary motion; a `high` data film may take only the parallax
ground and the annotate-on-the-mark discipline. What makes it `high` is that the
frame was **built for its subject** rather than assembled from parts.

## The same beat at three tiers

Take one beat: a headline landing over the product.

- **Low** — the words fade in and blur to sharp, then hold. The product is already
  there. One move, done. (`motion.md` numbers a blur-in at about 0.13 s if you want a
  figure; a slow reveal is a different move, not a longer blur.)
- **Medium** — the camera pushes 6% over the beat on one ease while the product's
  highlight travels once; the words land second, per word, and hold dead still.
- **High** — the product sits in a lit world with a floor and a rim; the push is on a
  rig with a parallax background two planes deeper; the highlight is a specular pass
  with a real falloff; the words land and a trailing underline settles 100 ms behind;
  the ground's colour floods as the beat ends, into the next world.

Same beat, same duration, same message. The difference is craft, not content.

## Rules that apply at every tier

- **Never raise complexity to justify a thin idea.** If the beat is weak, the fix is
  the beat.
- **Never lower complexity to go faster.** Speed is a `mode` decision
  (`mode.md`); dropping depth is a separate choice.
- **A `quick` `high` film still builds the hard scene.** Quick drops the review
  rigour, not the technique.
- **Keep the tier honest in `SPEC.md`.** Write what each shot is made of, so a shot
  that drifted simpler than its neighbours is visible on the page.
