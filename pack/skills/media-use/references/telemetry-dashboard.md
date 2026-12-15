# media-use usage dashboard

This describes the dashboard schema of the **official upstream media-use
telemetry**. The bundled skill's local edit helpers (`transcribe`,
`transcript-cut`, `audio-duck`) are a no-op helper: they emit no events, so
those paths contribute nothing to a dashboard. `resolve` and the other CLI
commands do not use that helper — they run the separately acquired official
HyperFrames CLI, which emits the events below under its own telemetry and
opt-outs. Local complement for this bundle: `resolve --stats` (same questions,
from `.media/` + `~/.media`, no dashboard access needed).

**Consent in this bundle.** Emitting these events is opt-in: none of the bundled
instructions send them, and `hyperframes events --skill=<id>` /
`hyperframes feedback` run only when the person explicitly asks. The official
CLI's `resolve` still emits `media_use_*` on its own default, so the dashboard
below describes what that tool does, not what this bundle triggers. Verified on
the pinned `0.9.72`: with `HYPERFRAMES_NO_TELEMETRY=1` or `DO_NOT_TRACK=1` set,
the command makes no network attempt at all, so those events never arrive.

## Identity (official CLI telemetry only)

Official CLI events attribute to the **same person as the hyperframes CLI and
studio** — its shared install id in `~/.hyperframes/config.json` (`anonymousId`),
stitched to the HeyGen account (`$identify`, `distinct_id` = email/username) on
sign-in. Not fully anonymous by design; pseudonymous before sign-in,
account-linked after. `$ip:null`. Opt-out: `HYPERFRAMES_NO_TELEMETRY=1` /
`DO_NOT_TRACK=1` / `hyperframes telemetry disable`, which are the portable
switches. CI splits by surface: the `media-use` engine stops on `CI=true`/`CI=1`
and `NODE_ENV=development` through its own helper, but `events`/`feedback` do not
(for them CI only excludes canary cohorts). The bundled local edit helpers are
excluded from all of this because they send nothing; `resolve` runs the official
CLI and is covered by that tool's telemetry above.

## Event catalog (official CLI schema; not emitted by this bundle)

The official CLI's media-use events carry `surface: "media-use"`. Event
**properties are coarse** — never intent text, file names, or paths.

| Event                                                                  | Fires on                                  | Key properties                                                         |
| ---------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------- |
| `media_use_resolve`                                                    | a resolve that produced/returned an asset | `type`, `source`, `provider`, `via`, `local_only`, `provider_override` |
| `media_use_resolve_miss`                                               | a resolve that found nothing              | `type`, `local_only`, `provider_override` (no intent)                  |
| `media_use_candidates`                                                 | `--candidates` / `--dry-run` listing      | `type`, counts                                                         |
| `media_use_doctor_run`                                                 | `--doctor`                                | `ok`, `checks_failed`, `failed[]`                                      |
| `media_use_compare`                                                    | `grade-compare` / `compare`               | `command`, `cells`, `truncated`, `total`, `render_ready_timed_out`     |
| `media_use_transcribe` · `media_use_duck` · `media_use_transcript_cut` | audio-engine ops                          | op-specific                                                            |

## Dashboard tiles

1. **Invocation volume** — `query-trends`, count of `media_use_resolve` over time (daily). "How much."
2. **By media type** — `media_use_resolve` broken down by `type` (bgm/sfx/image/icon/logo/voice/grade/lut). "For what."
3. **Resolve hit-rate** — trends formula: `A / (A + B)` where A = `media_use_resolve`, B = `media_use_resolve_miss`. "Is the catalog covering needs."
4. **Provider mix** — `media_use_resolve` broken down by `provider`; a second tile by `via` (`url` / `params-fallback` / `params`) to catch CDN→params LUT downgrades.
5. **Top misses** — `media_use_resolve_miss` broken down by `type` (the tuning signal — pair with local `resolve --stats`, which also shows the missed _intents_ that telemetry deliberately omits).
6. **Doctor health** — `media_use_doctor_run` broken down by `failed[]` (which dependency check fails most) + `checks_failed` distribution.
7. **Compare cost** — `media_use_compare` by `command`, plus `truncated` / `render_ready_timed_out` rates (observe before lifting the 16-cell cap).
8. **Adoption (optional)** — if the `first_run` property ships (plan U5), segment `media_use_resolve` first-run vs repeat.

## Recreate in an analytics dashboard

For each tile, confirm the event/property schema, build its trend or breakdown,
then add it to a dashboard. Keep names prefixed `media-use:` so the dashboard is
greppable. Cross-surface note: because identity is shared with CLI/studio, you
can also break these down by the same person across `cli_command*` and `studio:*`
events.
