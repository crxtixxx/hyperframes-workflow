# Handoff

## Two folders per film

Every film gets one folder, with a work folder and an output folder inside it:

```text
<project-root>/hyperframes/<slug>/work/     the HyperFrames project — everything the build needs
<project-root>/hyperframes/<slug>/output/   the delivered film, and nothing else
```

`<slug>` is the film's name in lowercase with hyphens, the same one in `SPEC.md`.

**Work folder** — scaffold and build here. The CLI puts `index.html`, `compositions/`,
`assets/` and its own `.hyperframes/` cache in it; add `SPEC.md`, `STORYLINES.md`,
`REVIEW.md`, audio, generators, cue sheets, test renders. A `scratch/` subfolder for
verification stills is fine.

```bash
npx hyperframes init hyperframes/<slug>/work --non-interactive --skill hyperframes-designer
mkdir -p hyperframes/<slug>/output
```

`init`'s argument is a path from where you run it, so run it from the project root — not
from inside the folder, which would nest a second project one level down. `--skill` stamps
the render telemetry so films from this skill are attributed to it.

**Output folder** — only the finished video files, directly in it. No HTML, no WAV, no
JSON, no README, no `Output/` wrapper, no scratch. An optional `Samples/` beside them
holds stills or clips the person is meant to open.

- Render and verify in `work/`, then copy **only the verified file** to `output/`.
- If `output/` already holds non-video files, say so and ask before touching them.
  Never delete.
- A project that predates this layout keeps its old folders; use the new one for new
  films rather than moving someone's existing work.

## Rendering

`npx hyperframes render` produces the film. Render when the person approves the preview,
asks for the file, or asks for no stops; otherwise stop at the preview.

- Default to the composition's own size and fps. Do not silently change the aspect
  ratio, and do not add a voiceover or captions nobody asked for.
- `-q delivery` for a final, `looks` while iterating, `draft` for a quick look.
- Verify before publishing — this is `mode.md`'s floor item 5, and it checks the **sound
  you resolved, element by element**, because a film that asked for a music bed and
  rendered with only effects has an audio stream and is still wrong:

```bash
ffprobe -v error -show_entries \
  stream=codec_type,width,height,r_frame_rate,nb_frames \
  -show_entries format=duration,size -of default=nw=1 <file>
npx hyperframes audio <file> --json     # loudness, onsets, silence
```

Report the absolute path in `output/`, resolution, fps, duration, size, and which of the
resolved sound elements are actually in the file.

## The delivery note

Four things, briefly, in the person's own words:

1. What the film is and where the file is — plus the work folder, so they can keep
   editing.
2. The specs: resolution, fps, duration. In `methodical` mode also point at `REVIEW.md`;
   in `quick` mode there is none, so the note carries it.
3. What you assumed, what you chose on purpose, and anything you could not check. Name the
   mode and what it skipped (`mode.md`), say if the object was built from code rather than
   photographed, and say if the sound was measured rather than heard.
4. One natural next step — a vertical cut, the storyline you did not build, the shot you
   would improve with more time, or the line `npx hyperframes preview` prints.

Two sentences of prose per item is plenty. A wall of bullets about lint codes is not a
delivery note.