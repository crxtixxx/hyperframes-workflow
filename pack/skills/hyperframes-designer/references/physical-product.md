# A physical product

For a device, a watch, a piece of hardware, a bottle, a tool — anything with no
interface to point a camera at.

`types/launch.md` assumes the product has a screen: real UI, a cursor that clicks,
panels that morph, a result that returns to the workspace. Point that rigour at an
object with no UI and the film has nothing to follow, so it fills the gap with the
only shapes left — cards, numbers and labels. That is how a product film becomes a
spec sheet. This file is the replacement.

## 1. One object, built once

The object is a single component: one set of materials, one light rig, one edge
treatment. Re-staged with transforms, never redrawn. Two independently drawn
versions of the same object never look like the same product, and a film where the
hero looks slightly different in every shot reads as a mockup, not a product.

Where the object comes from, best first:

1. **The real thing** — their photography, their renders, the brand's own asset
   files. This always wins.
2. **A real capture** — `npx hyperframes capture <url>` of the product page, for the
   screenshots that are genuinely the product.
3. **Built from code** — DOM and SVG, as a last resort when there is no image at
   all. Then: build it once, share it, and stage it only by transform. A consistent
   simplified object beats a detailed one that changes shape between shots.

If the object is built from code, say so in the reply. Do not present a built
object as a photograph of the product.

## 2. The shot ladder

The failure this file exists to prevent is a product film that is one composition
repeated. Below are the shots that carry an object and what each is for. **Choose
from them — the list is a menu, not a checklist.** A 6 s film may need two of them; a
45 s film may use all five and repeat one.

What matters is that consecutive shots differ in **scale, world, or subject
position**, not that any particular shot appears.

| Shot | What it is | Why it earns its place |
| --- | --- | --- |
| **Hero** | the object on its ground, one slow push | establishes the thing itself |
| **Macro** | one machined detail filling the frame — a crown, a seam, a clasp, a port | proves material quality; the single most convincing shot in the film |
| **Range** | the finishes, colourways or sizes shown so each is legible **without a uniform row of identical objects** — a staggered or tilted lineup in depth, one object mid-change, a split face | shows range without a word of copy |
| **In context** | the object at human scale in a real world, in use | gives the viewer somewhere to put themselves |
| **End card** | mark, name, price or claim, call to action | the only place the brand may be still and centred |

The macro shot is the one that gets dropped and the one that matters most. A
machined detail under a hard key is the difference between "a render of a watch" and
"a watch".

## 3. Light it

Name the light rig in the `LOOK:` line, as numbers. A physical object with no stated
light reads as flat vector art.

- **Key** from one side, above the horizon; **rim** from behind and opposite, hotter
  than the key (name the ratio, e.g. +1.5×, rather than a stops figure — no shipped
  doc gives one); a **contact shadow** under the object and a soft ground gradient
  behind it. That trio is what makes an object sit in space.
- **Materials need a rule, not a colour.** Titanium is a bead-blasted anisotropy
  with a polished chamfer catching the rim. Glass has an edge highlight, a dark
  falloff and one specular sweep, once, as the object enters — not a permanent glow.
- **Grain and vignette at percentages** in the `LOOK:` line, deliberately small: the
  shipped examples sit at **2% grain** and a **6% vignette** (`spec.md`; a preset uses
  4% grain), and the effect is a texture, not a wash. Anything past about 8% reads as
  noise under H.264 at 1080.
- `types/3d.md` has the materials and camera notes, and `motion.md` the camera craft:
  one hero move per shot, **0.3–0.6 s** (`motion.md`; `types/launch.md` gives a
  narrower 0.4–0.6 s for screen products), arriving with motion blur rather than
  drifting.

A dark ground with a single warm accent is the tool's documented default
(`spec.md`), which is a reason to notice it, not a rule against darkness. If the
object genuinely belongs in the dark, take it deliberately, make the light do real
work, and say that you chose it — in `REVIEW.md` in methodical mode, in the reply in
quick.

The better question is where this product would actually be photographed: a studio
sweep, a workshop bench, a wrist in daylight, a lightbox, a kitchen counter. Take the
ground from that answer, and the film looks like it was made for the product rather
than for a template.

## 4. Specs are copy, not composition

A number on screen must be **earned by a shot** (`story.md` §2, *A number lands*):
one real figure, made physical, at the moment the film has proved it.

- A feature list as three cards, a KPI grid, "PEAK BRIGHTNESS 3,000 NITS" in a glass
  card — these are the shapes to avoid, and the last is also the tell of a film that
  researched its subject and converted the research into copy instead of into shots.
  **Unless** the brand's own material or the person's reference uses that shape, and
  then only as they use it (`$HF/references/spec.md`, *BANNED by default*).
- One number, one shot, one reason the viewer believes it — allowed, and good.

If the research found the category's headline figures, the right use of them is a
shot that *shows* the thing the figure measures.

## 5. Tells for this kind

- the hero object small, centred, in a dark void;
- the same three-quarter pose in every shot, re-framed;
- specs as a KPI grid or a glass card;
- a feature list as three cards;
- an invented dashboard standing in for the product working;
- the logo docked in a corner;
- every shot entering the same way.

When your first render shows any of them, fix the shot rather than the copy.

## 6. Kinetic type

Type carries a product film more than a UI film, because there is often nothing else
to move. The numbers are `film.md` (*Short motion pieces*), restated here only so a
product film does not have to open that file: 3–7 words per scene, a count-up running
1.2–1.6 s and then holding, landing on a downbeat or a hard stop. Where the two ever
disagree, `film.md` wins.

- Type is read, not watched. It must not move while it is being read, and must not
  drift after it lands — unless the reference film does otherwise on purpose, for that
  beat.
- One to three words at display scale beats a sentence. If the words do not fit, cut
  words — never shrink the type (`spec.md`, *Composition numbers*).
- A line holds roughly `0.5 s + 0.3 s per word`, and the last line holds at least
  2 s.
