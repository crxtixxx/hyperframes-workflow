# Sound effects (SFX)

Named sound effects resolve through the shared audio engine
(`scripts/audio.mjs` → `scripts/lib/sfx.mjs`). One cue, one route, in order:

1. **The project's own files first.** Every regular file under `assets/sfx/`,
   `sfx/` and `.media/sfx/` (recursively) is a candidate. A match is referenced
   **where it lies** — copied nowhere, reclassified nowhere, its bytes never
   touched. Symbolic links are never followed, and an effect the engine itself
   wrote earlier is not a project source (it must not shadow a later query).
2. **The bundled compact collection.** A small curated set drawn from the
   maintainer's personal recordings — not the upstream library — that ships with
   this skill (`audio/assets/sfx/collection.json` and
   `audio/assets/sfx/collection/`). A match is copied into `assets/sfx/` through
   the engine's usual collision logic, so it never lands on a file of yours.
3. **Openverse** (CC0 / CC BY only, no account) when neither local route answers.
4. **The stock manifest** (`audio/assets/sfx/manifest.json`), when present.

Openverse requires no account or key. **This sanitized skill bundle omits the
upstream stock audio files**; the compact collection above is drawn from the
maintainer's own recordings, not the upstream library. For the larger licensed
stocked/offline library, acquire the official HyperFrames CLI separately and use
its media-use resolver.

## Queries and matching

Name effects concretely (`glass shatter`, not `dramatic sound`); a vague query
returns a poor match. Matching is case-insensitive and deterministic:

- A **normalized exact key or name** wins first (`whoosh` → the `whoosh` entry).
- Otherwise **whole tokens** must all appear (`ui click` → `ui-click`; `risers`
  → the `riser` entry). Category plurals fold to their singular
  (`clicks`/`risers`/`impacts`/`whooshes`/`stutters`), and `woosh` is normalized
  to `whoosh`.
- Among whole-token matches the shortest key wins, then alphabetical.

## Local command

Resolve one cue offline-first against the project, print the result as JSON and
record its provenance:

```bash
node <SKILLS>/media-use/audio/scripts/lib/sfx.mjs --project . --query "whoosh"
# → { "sound": { "file": "assets/sfx/whooshes-whoosh.mp3", "source": "local", … }, "anomalies": [] }
```

`--sfx-lib <dir>` points the collection lookup at another library (a custom
folder with `collection.json`). Positional `<project> <query>` is accepted too.
Browse `audio/assets/sfx/collection.json` for the concrete exact keys before
guessing at intents.

## Cues — request → meta

Each line names the effects it wants: `lines[].sfx: ["whoosh", "ui click"]`. The
engine flattens these into cues, resolves each, dedupes identical `(id, name)`
pairs (the same effect named twice downloads/copies once), and writes
`audio_meta.sfx[]`:

```jsonc
{
  "id": "3",                       // joins the cue to the caller's model (frame / scene / segment)
  "name": "whoosh",
  "file": "assets/sfx/whoosh.mp3", // downloaded or local, relative to project root
  "source": "project" | "local" | "openverse", // which route resolved it
  "offset_s": 0,                   // delay from the line's start
  "duration_s": 0.57,
  "volume": 0.35,                  // SFX sit UNDER voice + BGM
  "license": "by",                 // Openverse only: "cc0" or "by"
  "credit": "\"Swoosh\" by Ana is licensed under CC BY 4.0. …" // Openverse only
}
```

`source: "project"` is a file of yours, used in place and left as yours (the
media manifest records it as the person's own, so a later run never overwrites
it). `"local"` is the bundled collection or stock manifest. `"openverse"` is the
online route.

A cue that matches nothing is **skipped** (recorded as an anomaly); SFX never
blocks a render. No route replaces a file of yours already at the output name:
the cue gets the next free name (`whoosh-2.mp3`), reported as an anomaly, and
`file` carries the real path.

## Openverse

One search per distinct effect name (20 results, `license=cc0,by`; each result's
licence is checked again). The pick keeps Openverse's relevance order, prefers
clips that fit a cue (15 s at most; past ~4 s ranks lower) and CC0 over CC BY
when they are close. The file lands at `assets/sfx/<slug>.<ext>` and `duration_s`
comes from the result. Anonymous use allows 20 searches a minute and 200 a day:
after that, this bundle's helper skips unresolved cues; use the official CLI for
its stocked library.

## Licences

Only **CC0** and **CC BY** sounds are used: never NonCommercial, ShareAlike or
NoDerivatives. Each CC BY sound is credited in the project's `assets/sfx/CREDITS.md`
(title, creator, licence, source link) and its `audio_meta.sfx[]` entry carries
`license` and `credit`. Tell the person to include those credits wherever the
video is published. Files you place in the project are your own — keep whatever
licence they carry.

## Rules

- **Volume ~0.35.** SFX must sit under narration and BGM, not fight them.
- **No match → skip, don't fail.** A missing effect logs an anomaly and moves on; never a render blocker.
- **Project files first, then the bundled collection, then Openverse — never generation.**
- **One asset per distinct name.** Reuse across lines is deduped to a single search and download, many cues.
- **Credit CC BY sounds.** `CREDITS.md` lists them; keep it with the project.
