# SuperReels — notices and provenance

## First-party source and changes

The six skills `hyperframes`, `hyperframes-cli`, `hyperframes-registry`,
`media-use`, `reverse-any-video`, and `style-sampling` are sourced from the
official [HeyGen HyperFrames repository](https://github.com/heygen-com/hyperframes),
tag `v0.9.72`, commit
`cf28a00053074df2afeb20da225400bd0dc7add0`. The root `LICENSE` is the Apache
License 2.0 supplied at that exact revision. These six skill trees were copied
from the repository's `skills/` directory, not reconstructed from the npm
package.

`hyperframes-designer` is first-party content authored by Cristi, based on the
local designer skill. It is included under Apache-2.0 with the user's approval.
Its `SKILL.md` was adjusted for this fork: references to omitted examples and
the private research archive were removed; the update guidance now assigns
updates to this bundle's pack installer; optional upstream skills that are not
included are identified as external. `motion-designer` is likewise first-party
content authored by Cristi and bundled under Apache-2.0; it ships `SKILL.md`,
`LIBRARY.md`, and `motion-kit.js`.

The following upstream files are intentionally modified in this bundle:

- `skills/media-use/scripts/lib/telemetry.mjs`: the telemetry helper is a
  compatible no-op (`track()` sends nothing; `optedOut()` returns true). The
  upstream PostHog client key and telemetry collection/identity code are not
  included. The official HyperFrames CLI itself is unchanged.
- `skills/media-use/audio/scripts/lib/sfx.mjs`,
  `skills/media-use/audio/scripts/lib/media-record.mjs`,
  `skills/media-use/audio/scripts/lib/openverse.mjs`,
  `skills/media-use/audio/scripts/audio.mjs`,
  `skills/media-use/audio/references/sfx.md`,
  `skills/media-use/references/resolve.md`,
  `skills/media-use/references/audio.md`,
  `skills/media-use/references/setup-providers.md`,
  `skills/media-use/SKILL.md`, and
  `skills/hyperframes-designer/references/preflight.md`: SFX resolution now runs
  project files first (`assets/sfx`, `sfx`, `.media/sfx`, recursively), then a
  bundled compact collection (`audio/assets/sfx/collection.json` +
  `collection/`), then Openverse, then the stock manifest. A project file is
  referenced in place and recorded as the person's own, never copied or
  overwritten, and an engine-made output never shadows a later query. `sfx.mjs`
  gains a guarded direct CLI and a `project` provenance source;
  `media-record.mjs` maps it. These docs direct agents to that local SFX
  resolver first. The upstream Pixabay MP3 library is still omitted, and the
  larger stocked/offline library remains available only through the separately
  acquired official CLI.
- `skills/media-use/references/meta.md` and
  `skills/media-use/references/telemetry-dashboard.md`: corrected to state that
  this bundle's helper emits no telemetry, and to distinguish the unchanged
  official CLI's telemetry and opt-outs.
- The six skill entrypoints (`skills/hyperframes/SKILL.md`,
  `skills/hyperframes-cli/SKILL.md`, `skills/hyperframes-registry/SKILL.md`,
  `skills/media-use/SKILL.md`, `skills/reverse-any-video/SKILL.md`,
  `skills/style-sampling/SKILL.md`) no longer instruct a startup usage beacon.
  Telemetry and feedback are documented as opt-in: they run only when the person
  explicitly asks, and both honour `HYPERFRAMES_NO_TELEMETRY=1` and
  `DO_NOT_TRACK=1` — verified against the pinned 0.9.72 CLI, where either
  variable stops the send before any socket is opened.
- `skills/hyperframes-cli/references/feedback.md`,
  `skills/hyperframes-cli/references/upgrade-info-misc.md`,
  `skills/media-use/references/meta.md` and
  `skills/media-use/references/telemetry-dashboard.md`: feedback and telemetry
  are described as opt-in for this bundle, while the official CLI's own default
  and opt-outs are stated as they are upstream.
- `skills/media-use/SKILL.md` and `skills/media-use/references/resolve.md`: the
  documented reuse scope is the project's `.media/`; global `~/.media/` reuse and
  promotion are explicit opt-in (`--candidates` → `--reuse`), with the upstream
  auto-promote/auto-import behaviour recorded as a limitation and
  `HYPERFRAMES_MEDIA_HOME=<project dir>` as the project-only route. The official
  CLI itself is unchanged.
- `skills/hyperframes-designer/SKILL.md`: stale local example/research paths and
  fork update directions were revised as described above; the skill now resolves
  the bundled `hyperframes` sibling before any global npm copy and states one
  launcher invocation and the pack-owned update/pinned-CLI convention.
- `skills/hyperframes/scripts/plugin-cli.mjs`: the standalone selection now pins
  the tested release exactly (`hyperframes@0.9.72`, `PINNED_CLI`) instead of a
  floating `>=` range; `CLI_FLOOR`, the `--cli-version` override, the
  `HYPERFRAMES_STANDALONE_CLI_VERSION` override and the plugin-manifest pin are
  unchanged, so a true upstream standalone install keeps its own behaviour.
- `skills/hyperframes/references/plugin-installation.md`: documents the pinned
  default and adds the SuperReels-pack (receipt-managed fork) invocation and
  update rules.
- `skills/hyperframes/references/skill-lifecycle.md`: the core set and update
  commands are scoped away from the receipt-managed pack, whose installer owns
  updates.
- `skills/hyperframes-cli/SKILL.md`: the runtime line states the pinned release's
  Node floor (22.12+) instead of the looser `Node.js 22+`.

Other source files are from the identified upstream revision, subject to the
filters below. This release intentionally omits upstream `*.test.*` and
`*_test.py` files, Apple `.DS_Store` metadata, `.gitignore` files, environment
files, and all standalone `media-use/audio/assets/sfx/*.mp3` files. It also
omits the accompanying Pixabay `CREDITS.md`: none of those upstream sound
recordings is redistributed in this pack. In place of that library this fork
bundles its own compact curated SFX collection
(`skills/media-use/audio/assets/sfx/collection.json` and `collection/`), drawn
from the maintainer's personal recordings, not the upstream library; it is a
separate selection, not the upstream Pixabay set. The upstream manifest is
retained as metadata for a clear missing-audio diagnostic. The user's designer
examples, renders, and private research archive are not included.

## Third-party materials and dependencies

The HyperFrames `code-editorial` preset includes these font files:

- EB Garamond — `skills/hyperframes/assets/frame-presets/code-editorial/fonts/`,
  notice `OFL-eb-garamond.txt`.
- Inter — same directory, notice `OFL-inter.txt`.
- JetBrains Mono — same directory, notice `OFL-jetbrains-mono.txt`.

Each font's SIL Open Font License 1.1 notice is kept alongside its files. The
font licenses apply independently of this bundle's Apache-2.0 license.

No GSAP library, video, audio recording, or other standalone media is bundled.
The skills describe or invoke independently installed tools and services,
including Node.js/npm, FFmpeg, HyperFrames CLI, HeyGen, Google AI, Openverse,
and optional local model tools. Their own terms apply. Some preset showcase
HTML may load external browser libraries by URL; those are not vendored here.

## License

Except for separately licensed third-party fonts, the included first-party
content is licensed under Apache License 2.0. See the accompanying `LICENSE`.
Source changes and exclusions are summarized above.
