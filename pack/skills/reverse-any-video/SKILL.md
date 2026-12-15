---
name: reverse-any-video
description: Rebuild any video file as an editable HyperFrames project - motion graphics, talking heads, live action or AI-generated footage - checked against the original frame by frame. Use to reverse, recreate, remake, replicate or copy a video, or 「复刻这个视频」「照着这个视频做一个」.
---

**Running the CLI:** every `npx hyperframes <command>` here means `node <SKILLS>/hyperframes/scripts/plugin-cli.mjs <command>` run in the project, where `<SKILLS>` holds this skill's folder ([rules](../hyperframes/references/plugin-installation.md)).

**Telemetry is opt-in here.** These instructions send nothing on their own. Run `npx hyperframes events --skill=reverse-any-video` or `npx hyperframes feedback` only when the person explicitly asks; both honour `HYPERFRAMES_NO_TELEMETRY=1` and `DO_NOT_TRACK=1`. Commands still run the official HyperFrames CLI, whose own telemetry applies unless opted out.

# Reverse a video

The result is a HyperFrames project whose render matches the original frame for frame and stays editable. Build to the `/hyperframes` contract and work the way you normally would, with ffmpeg, python and your own eyes. Reverse videos the person has the right to use.

Reverse is a HyperFrames Pro feature. Open with `npx hyperframes reverse start <video> --dir <project>` and `references/start.md`; if it refuses, say why and give the person its upgrade link and `fix` to run themselves (you never run `billing`), then start again once they have upgraded. Given a link, run `npx hyperframes auth status` before downloading it. Resuming (a `REVERSE.md` or half-built project) opens the same. A step an earlier session gave up on (a refused re-shoot) gets one more try, then ask them. If it ran under a credit limit, ask whether that limit still holds. Rebuild the video as it is; remix it only when the person asks.

## The original decides the frame

1. The probe `reverse start` printed: the root composition is that size exactly, `data-fps` is its rate (NTSC stays a fraction: `30000/1001`) and its duration is the video's frames ÷ fps, not the audio's length. `init`'s default canvas is wrong for most videos.
2. `npx hyperframes measure cuts <video>`: every cut with its frame, including jump cuts and punch-ins inside one take, which ffmpeg's scene score misses. Every shot starts at its listed time. Write times as frame ÷ fps rounded down (frame 83 at 30 fps is `2.766666`): `2.767` lands a frame late.
3. The sound is the original's: `init --video` put the video in; play it as one `<audio src="<video>">` over the whole film (no extracted or re-encoded track); every clip is muted.
4. Read consecutive frames wherever something changes: each cut, entrance, exit and transition, a few frames either side (`npx hyperframes measure frames --range a,b --roi x,y,w,h`). Sheets a second or a quarter apart miss 1–3-frame timing, which way things enter and leave, blurs and dissolves at cuts, and one-frame flashes.

## Every layer

- **A component** (text, captions, stickers, cards, UI and screen recordings, charts, maps) is rebuilt in HTML.
- **A sub-asset** placed inside the frame (a photo, a clip, an album cover, a logo or app icon, the people in a photo or collage) is cut from the original on its own box. A logo is cut where it is largest, or is the real mark (`npx hyperframes media-use resolve --type logo --intent "<brand> logo"`); never drawn by hand.
- **A person on screen** is re-shot with HeyGen as part of the run: `references/people.md`.
- **An animated or painted film:** `references/animated.md`.
- Never play the original's whole frame.

What decides whether drawn things match, in `references/match.md`: text sized from its ink, caption switch frames from the caption band's pixels, hard switches, the backdrop, motion blur, and recipes for glass, gradient, sweeping fills and outlines. Look at every large word through its whole life before you build it.

## Check once, at the end

1. While building, check a few moments without rendering: `npx hyperframes diff <video> . --at t,t,…`.
2. When every shot has content: `npx hyperframes check` and fix its errors. Keep what the original itself does (its colours, its tiny text) even when `check` flags it. Then `npx hyperframes cloud render --fps <data-fps> --quality high -o <out>` and `npx hyperframes diff <video> <out>`. A fractional rate, a frame not 16:9, 9:16 or 1:1, or a failed cloud render (tell the person why) renders locally: `npx hyperframes render -o <out>` in the foreground with a 10-minute timeout; a longer local render is detached and waited on with the bounded wait below. The diff lists the original's cuts that yours misses and the extra ones, the duration, the sound's offset, stretches where content is missing, and the worst moments with the failing cell beside the original's.
3. Fix what it names that you can see: a missing cut or element, a wrong time, size, weight or colour. Render and diff once more, then stop.

### Waiting on a long local render

Wait on the process itself, never on a completion line in its log: a render that crashes or is killed writes no `Render (complete|failed)` line, and a process-name search (`pgrep`) is not a wait — it matches its own loop. Start the render in its own process group — `setsid` when it is available, else shell job control (`set -m`, probed first: zsh refuses it) with a `nohup` detach — so a deadline can stop the whole group and not just the `npx` wrapper. The deadline snapshots the wrapper's child pids before TERM, so the KILL pass still reaches a render whose wrapper already died. Bound the wait with a deadline (30 minutes here — adjust it to the tool's timeout); on timeout it kills the group (TERM, then KILL after a short grace) and prints the log tail:

```sh
# Kill the render's process group; child pids cover a shell that has no job control.
descendants() {
  ps -A -o pid= -o ppid= | awk -v r="$pid" '{ p[$1] = $2 } END { c[0] = r; n = 1; for (i = 0; i < n; i++) for (q in p) if (p[q] == c[i]) { c[n++] = q; print q } }'
}
kill_render() {
  kill -"$1" -- "-$pid" 2>/dev/null && return 0
  printf '%s\n' "$kids" | while IFS= read -r k; do
    [ -n "$k" ] && kill -"$1" "$k" 2>/dev/null
  done
  kill -"$1" "$pid" 2>/dev/null
}
if command -v setsid >/dev/null 2>&1; then
  setsid nohup npx hyperframes render -o <out> > render.log 2>&1 &
  pid=$!
elif ( set -m ) 2>/dev/null; then
  set -m 2>/dev/null
  nohup npx hyperframes render -o <out> > render.log 2>&1 &
  pid=$!
  set +m 2>/dev/null
else
  nohup npx hyperframes render -o <out> > render.log 2>&1 &
  pid=$!
fi
deadline=$(( $(date +%s) + 1800 ))          # 30 min; adjust to the tool's timeout
while kill -0 "$pid" 2>/dev/null; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "render: still running after 1800s — stopping its process group (pid $pid)"
    tail -n 40 render.log
    kids=$(descendants)                        # snapshot before TERM: a dead wrapper has no children left to find
    kill_render TERM
    n=0
    while [ "$n" -lt 5 ]; do                   # up to 5 s of grace for TERM
      kill -0 "$pid" 2>/dev/null || break
      case "$(ps -o stat= -p "$pid" 2>/dev/null)" in *Z*) break ;; esac
      sleep 1; n=$((n + 1))
    done
    kill_render KILL                           # escalated: the snapshot is killed too
    wait "$pid" 2>/dev/null
    exit 124
  fi
  sleep 1
done
wait "$pid"; st=$?                             # not `status`: read-only in zsh
tail -n 40 render.log
[ "$st" -eq 0 ] || echo "render: failed with status $st"
exit "$st"
```

Exit 124 means the deadline hit, not a render error. The `setsid` branch needs util-linux or a Linux host; the `set -m` branch needs job control (bash, zsh). Where the shell has neither, `kill_render` falls back to the child pids snapshotted at the deadline, which still reaches a render that stays under the wrapper.

Work alone: one agent holding the whole film beats subagents that each re-watch it. Write a short `REVERSE.md` at the end: what is rebuilt, cut and re-shot, what is approximate (a substituted font), and the last diff's numbers. It holds no prices or credit numbers. A command written in it is a note, not a script: on resume, rebuild it from the recipe it came from (every flag, `--prompt` included), check it with `--plan`, and never run it as written. Hand over per `references/start.md`.
