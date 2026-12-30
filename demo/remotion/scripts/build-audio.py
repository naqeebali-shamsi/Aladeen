"""Builds src/timeline.json and public/audio/mix.wav from the recorded voice lines.

The narration sets every cue: visuals and sounds both read the same timeline.
Music and effects are synthesised here, so nothing needs a licence.
Needs Python with numpy, and ffmpeg on PATH. Run from demo/remotion:

    python scripts/build-audio.py
"""
import json
import re
import subprocess
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SR = 44100
RNG = np.random.default_rng(8)
# Seconds of silence before and after each line.
PADDING = {
    "hook": (0.6, 0.7), "promise": (0.2, 1.7), "codex": (0.5, 0.9), "claude": (1.0, 1.3),
    "omp": (1.0, 1.6), "patterns": (0.5, 1.0), "close": (0.3, 2.8),
}
SPOKEN = {"A.I.": "AI", "O.M.P.": "OMP"}


def words(alignment):
    out, chars, start = [], "", None
    rows = zip(alignment["characters"], alignment["character_start_times_seconds"], alignment["character_end_times_seconds"])
    for char, begin, end in rows:
        if char.isspace():
            if chars:
                out.append([chars, start, last])
            chars, start = "", None
            continue
        start = begin if start is None else start
        chars, last = chars + char, end
    if chars:
        out.append([chars, start, last])
    return [[SPOKEN.get(w, w), s, e] for w, s, e in out]


def build_timeline():
    scenes, now = {}, 0.0
    for line in json.loads((ROOT / "vo-script.json").read_text("utf8")):
        lead, tail = PADDING[line["id"]]
        spoken = words(json.loads((ROOT / "voice" / f"{line['id']}.json").read_text("utf8")))
        voice = now + lead
        spoken = [[w, round(voice + s, 3), round(voice + e, 3)] for w, s, e in spoken]
        end = spoken[-1][2] + tail
        scenes[line["id"]] = {"start": round(now, 3), "voice": round(voice, 3), "end": round(end, 3), "words": spoken}
        now = end

    def at(scene, word, nth=0, edge=1):
        found = [w for w in scenes[scene]["words"] if re.sub(r"\W", "", w[0]).lower() == word]
        return found[nth][edge]

    cues = {
        "limit": at("hook", "limit"), "ask": at("hook", "what"),
        "stop": at("promise", "stop"), "carry": at("promise", "carry"), "command": at("promise", "one", 1), "connected": at("promise", "connects"),
        "prompt1": at("codex", "prices"), "fix1": at("codex", "codex"), "pass1": at("codex", "first", 0, 2),
        "note1": at("codex", "leaves"), "decided": at("codex", "decided"), "tried": at("codex", "tried"), "next": at("codex", "next"),
        "switch1": scenes["claude"]["start"] + 0.1, "prompt2": at("claude", "continue"), "read2": at("claude", "reads"),
        "keeps": at("claude", "keeps"), "fix2": at("claude", "fixes"), "pass2": at("claude", "second", 0, 2), "note2": at("claude", "second", 0, 2) + 0.55,
        "switch2": scenes["omp"]["start"] + 0.2, "prompt3": at("omp", "continue"), "fix3": at("omp", "third"), "pass3": at("omp", "passes"),
        "sessions": at("patterns", "sessions"), "failures": at("patterns", "failures"),
        "name": at("close", "aladeen"), "stopHere": at("close", "stop"), "continueThere": at("close", "continue"),
    }
    return {"duration": round(now, 3), "scenes": scenes, "cues": {k: round(v, 3) for k, v in cues.items()}}


def freq(note):
    return 440 * 2 ** ((note - 69) / 12)


def tone(note, seconds, decay, harmonics=(1, 0.35, 0.12)):
    t = np.arange(int(SR * seconds)) / SR
    wave_ = sum(a * np.sin(2 * np.pi * freq(note) * (i + 1) * t) for i, a in enumerate(harmonics))
    return wave_ * np.exp(-t * decay) * np.minimum(1, t / 0.004)


def lowpass(x, cutoff):
    spectrum = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(spectrum / np.sqrt(1 + (f / cutoff) ** 4), len(x))


def put(track, at, sound, gain, pan=0.0):
    i = int(at * SR)
    sound = sound[: max(0, len(track) - i)]
    track[i:i + len(sound), 0] += sound * gain * np.sqrt((1 - pan) / 2) * 1.414
    track[i:i + len(sound), 1] += sound * gain * np.sqrt((1 + pan) / 2) * 1.414


def music(timeline):
    total = timeline["duration"]
    track = np.zeros((int(total * SR) + SR, 2))
    beat = 60 / 92
    bar = beat * 4
    chords = [(45, [57, 60, 64, 71]), (41, [57, 60, 65, 69]), (48, [55, 60, 64, 71]), (43, [55, 59, 62, 69])]
    work, rest = timeline["scenes"]["codex"]["start"], timeline["scenes"]["patterns"]["start"]
    finish = timeline["cues"]["name"]
    for n in range(int(total / bar) + 1):
        begin = n * bar
        root, notes = chords[n % 4]
        if begin > finish - bar / 2:
            root, notes = chords[2]
        length = int(SR * (bar + 0.9))
        t = np.arange(length) / SR
        shape = np.minimum(1, t / 0.7) * np.minimum(1, np.maximum(0, (bar + 0.9 - t) / 0.9))
        for k, note in enumerate(notes):
            for detune in (-0.06, 0.06):
                phase = RNG.random()
                saw = 2 * ((freq(note + detune) * t + phase) % 1) - 1
                put(track, begin, lowpass(saw, 750) * shape, 0.030, (k - 1.5) / 2.2 * (1 if detune > 0 else -1))
        busy = work <= begin < rest
        for eighth in range(8):
            when = begin + eighth * beat / 2
            if when > total - 3.5:
                break
            note = notes[[0, 2, 1, 3, 2, 1, 3, 2][eighth]] + 12
            put(track, when, tone(note, 1.1, 5.5), 0.055 if busy else 0.032, 0.45 if eighth % 2 else -0.45)
            if busy and eighth % 2:
                hat = RNG.normal(size=int(SR * 0.05))
                hat = (hat - lowpass(hat, 7000)) * np.exp(-np.arange(len(hat)) / SR * 90)
                put(track, when, hat, 0.018, 0.2)
        if begin < finish:
            for step in ((0, 2) if busy else (0,)):
                put(track, begin + step * beat, tone(root, 1.6, 2.2, (1, 0.25)), 0.13)
        if busy:
            for step in (0, 2):
                t = np.arange(int(SR * 0.28)) / SR
                kick = np.sin(2 * np.pi * (48 * t + 5 * (1 - np.exp(-t * 32)))) * np.exp(-t * 14)
                put(track, begin + step * beat, kick, 0.20)
    track = track[: int(total * SR)]
    fade = int(2.4 * SR)
    track[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 1.5
    track[: SR] *= np.linspace(0, 1, SR)[:, None]
    return track


def effects(timeline):
    cue = timeline["cues"]
    track = np.zeros((int(timeline["duration"] * SR), 2))

    def keys(at, count):
        for i in range(count):
            click = RNG.normal(size=int(SR * 0.022)) * np.exp(-np.arange(int(SR * 0.022)) / SR * 260)
            put(track, at + i * 0.055 + RNG.random() * 0.02, lowpass(click, 3800), 0.16, RNG.random() * 0.4 - 0.2)

    def whoosh(at, seconds=0.9):
        n = int(SR * seconds)
        x = np.linspace(0, 1, n)
        noise = RNG.normal(size=n)
        air = lowpass(noise, 500) * (1 - x) + lowpass(noise, 2200) * x
        put(track, at, air * np.sin(np.pi * x) ** 2, 0.42)

    def chime(at, notes):
        for i, note in enumerate(notes):
            put(track, at + i * 0.07, tone(note, 1.8, 3.4, (1, 0.5, 0.22, 0.1)), 0.13, i * 0.25 - 0.25)

    thud = tone(33, 0.9, 6, (1, 0.5, 0.2))
    put(track, cue["limit"], thud, 0.42)
    keys(cue["command"], 15)
    chime(cue["connected"], [72, 76])
    keys(cue["prompt1"] - 0.7, 20)
    chime(cue["pass1"], [72])
    put(track, cue["note1"], tone(64, 0.5, 9), 0.12)
    whoosh(cue["switch1"])
    keys(cue["prompt2"], 26)
    chime(cue["pass2"], [72, 76])
    put(track, cue["note2"], tone(64, 0.5, 9), 0.12)
    whoosh(cue["switch2"])
    keys(cue["prompt3"], 8)
    chime(cue["pass3"], [72, 76, 79, 84])
    keys(timeline["scenes"]["patterns"]["start"] + 0.25, 12)
    return track


def save(name, track):
    peak = np.abs(track).max()
    data = (track / max(1.0, peak) * 32767).astype("<i2")
    with wave.open(str(name), "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(SR)
        out.writeframes(data.tobytes())


def main():
    timeline = build_timeline()
    (ROOT / "src" / "timeline.json").write_text(json.dumps(timeline, indent=1) + "\n", "utf8")
    audio = ROOT / "public" / "audio"
    audio.mkdir(parents=True, exist_ok=True)
    save(audio / "music.wav", music(timeline))
    save(audio / "effects.wav", effects(timeline))
    scenes = timeline["scenes"]
    command = ["ffmpeg", "-y", "-v", "error"]
    for name in scenes:
        command += ["-i", str(ROOT / "voice" / f"{name}.mp3")]
    command += ["-i", str(audio / "music.wav"), "-i", str(audio / "effects.wav")]
    n = len(scenes)
    graph = [f"[{i}]aresample={SR},aformat=channel_layouts=stereo,adelay={int(s['voice'] * 1000)}:all=1[v{i}]" for i, s in enumerate(scenes.values())]
    graph.append("".join(f"[v{i}]" for i in range(n)) + f"amix=inputs={n}:normalize=0,apad=whole_dur={timeline['duration']},asplit[voice][key]")
    # The music dips while someone is speaking.
    graph.append(f"[{n}][key]sidechaincompress=threshold=0.03:ratio=5:attack=60:release=700[bed]")
    graph.append(f"[voice][bed][{n + 1}]amix=inputs=3:normalize=0:duration=longest,atrim=0:{timeline['duration']},loudnorm=I=-15:TP=-1.5:LRA=9,aresample=48000[out]")
    command += ["-filter_complex", ";".join(graph), "-map", "[out]", str(audio / "mix.wav")]
    subprocess.run(command, check=True)
    print(f"{timeline['duration']:.1f}s")


main()
