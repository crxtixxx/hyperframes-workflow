---
name: media-use
description: Get or make any media for a HyperFrames video - music, sound effects, images, icons, logos, voiceover, avatar and generated video, transcripts, cutouts, colour grades and looks - with HeyGen or free local tools, and mix placed audio. Also for footage that looks dark, flat or dull, or should be stylized or hidden.
---

**Running the CLI:** every `npx hyperframes <command>` here means `node <SKILLS>/hyperframes/scripts/plugin-cli.mjs <command>` run in the project, where `<SKILLS>` holds this skill's folder ([rules](../hyperframes/references/plugin-installation.md)).

**Telemetry is opt-in here.** These instructions send nothing on their own. Run `npx hyperframes events --skill=media-use` or `npx hyperframes feedback` only when the person explicitly asks; both honour `HYPERFRAMES_NO_TELEMETRY=1` and `DO_NOT_TRACK=1`. Commands still run the official HyperFrames CLI, whose own telemetry applies unless opted out.

# Media in HyperFrames

Media lands as a local file in the project's `assets/` with a ledger record; renders never fetch. One verb finds or makes it:

```bash
npx hyperframes media-use resolve --type <type> --intent "<what you need>" --project <dir>
```

It prints one line, `resolved <id> → <path> (<type>, <metadata>)`. List reusable assets first with `--candidates` and judge the fit yourself; reuse, ingest (`--from`) and adopt are in `references/resolve.md`. Reuse is project-scoped: this project's `.media/` is the scope, and another project's asset or the global `~/.media/` library is explicit opt-in (`--candidates`, then `--reuse <sha>`, with the person's agreement).

**Sound effects are the exception — resolve them locally first, offline, with no account or sign-in:**

```bash
node "<SKILLS>/media-use/audio/scripts/lib/sfx.mjs" --project "<dir>" --query "mouse click"
```

`<SKILLS>` is the folder holding the installed skills (where this `media-use` skill lives). The command prints JSON; use the returned `sound.file` (relative to the project) and `duration_s`. It searches the project's own files first, then a bundled compact collection, then Openverse. Browse `<SKILLS>/media-use/audio/assets/sfx/collection.json` for concrete exact keys before guessing at intents. This local route needs no asking: the "local tools only when the person asks" rule covers the optional generators (mflux, LTX, Kokoro), not SFX.

## Where it comes from

| Need | Free | HyperFrames credits | Local or the person's own key (only when they ask) |
| --- | --- | --- | --- |
| Music (`bgm`) | HeyGen catalog of 10k+ tracks (signed in) | Generated track | Local MusicGen |
| Sound effects (`sfx`) | Your project's own files, then the bundled compact collection; Openverse (credit CC BY) fallback; the larger stocked/offline library needs the separately acquired official CLI | | |
| Images, icons | HeyGen asset search, 75k+ (signed in) | Generated images | Local FLUX (mflux), if installed |
| Logos (`logo`) | theSVG, GitHub avatar, favicon; never redrawn | | |
| Voiceover (`voice`) | Voice Turbo, Free plan: 3 min a month | Voice Turbo on a paid plan, other HeyGen voices, cloning | `npx hyperframes tts` (Kokoro on device); own-key HeyGen / ElevenLabs / Gemini (`audio/references/tts.md`) |
| A presenter speaking | | Avatar video (`--type video`) | Local LTX for generic clips, if installed |
| Transcripts | `npx hyperframes transcribe` (Parakeet or whisper) | | |
| Cutouts | | Video: `--type cutout` | `npx hyperframes remove-background` |
| Grades, LUTs, looks | `npx hyperframes media-treatment` | | |

**Sign in.** Every time a request needs a HeyGen model or the catalog, run `npx hyperframes auth status` first. Not signed in: tell the person in one line that sign-in is free and gives the music catalog, asset search and 3 min of Voice Turbo a month on the Free plan, ask them to type an exclamation mark and `npx hyperframes auth login` in the prompt, and wait until they say it is done. Use local tools only when the person asks, not as a fallback (the local SFX resolver is exempt — it runs by default). When anyone mentions voiceover or narration, always offer both a paid/API route (HeyGen, ElevenLabs, or Gemini) and local Kokoro before generating; if they choose Kokoro, read `audio/references/kokoro.md` first. A configured key never picks a narration route by itself: voiceover goes remote only on an explicit provider selection (`request.provider` / `--provider`, `audio/references/tts.md`), and if the chosen route cannot run, say why instead of switching payer, service, or voice.

**Host apps.** Inside an app with its own media tools, use those first. When `HEYGEN_API_BASE` is set, the host pays: don't ask for a sign-in; relay a refused call's message as written and stop.

**HeyGen.** `npx hyperframes media-use generate` makes images, shots, talking photos, voices and music on the sign-in alone. Helpers and direct recipes need the [`heygen` CLI](https://developers.heygen.com/cli); if it is missing, give the link and wait until they say it is installed. Direct `heygen` recipes bill that CLI's own login: use them only when that payer is selected.

**Credits.** Plan for the best result: no cheaper or free swaps, no dropped items, unless asked to save cost. Don't volunteer prices, estimates or usage; `--plan` is for you. A credit limit the person sets: write it once to `.hyperframes/credit-limit.json` as `{"credits": N}`; every paid call then refuses what would go past it, GPT Image and H3 at estimate +10% (`references/heygen.md`) (`--max-credits` only tightens). Direct narration can't be priced in credits: any cap in the selected project (engine `--hyperframes`, standalone `heygen-tts.mjs` `--project`) holds the engine's HeyGen/Gemini/ElevenLabs voice lines and that script outright — local Kokoro is untouched, and never answer a refusal by switching provider or account or with a raw vendor call; the priced HeyGen alternative is `npx hyperframes media-use generate --type voice` on an approved route (`audio/references/tts.md`). A step that won't fit (a `--plan` over what is left, or a refused call): say what doesn't, ask before dropping or shrinking it. A refused call names a `billing` command: say why, ask them to run it, then retry.

## Looks on real footage

Feedback that footage is dark, flat or dull, should feel retro or printed, needs a face hidden, or needs a reveal is media intent. Inspect the real `<img>`/`<video>`, pick one intent, and follow `references/media-treatments.md`; persist with `npx hyperframes media-treatment`, never a CSS, SVG or `.cube` stand-in.

## Offer once, never add silently

Scan a piece you build or review once for concrete gaps (on-screen text with no voiceover, emoji standing in for icons, placeholder images, silent cuts, 10 s+ with no music, a colour cast) and offer the fixes in one ask. No signal, no suggestion; respect "leave it".

## Where to look

| Task | Read |
| --- | --- |
| Resolve, reuse, adopt, ingest, flags | `references/resolve.md` |
| Grading, LUTs, `grade-compare` | `references/grading.md` |
| Voiceover, music, sound effects, captions, transcription | `references/audio.md` |
| Cut, reframe or transform media; direct `heygen` recipes | `references/operations.md` |
| Treatments, realtime effects, overlays, reveals | `references/media-treatments.md` |
| Install, sign-in, credentials, `--provider`, `--local-only`, RAM ladders | `references/setup-providers.md` |
| `media-use generate`, HeyGen transcription, prices | `references/heygen.md` |
| Fades, gain, ducking, automation, effects, buses on placed tracks | `references/mixing.md` |
| Local commands: grade, cutout, loudness, beats | `references/local.md` |
| Remembered preferences | `references/memory.md` |
