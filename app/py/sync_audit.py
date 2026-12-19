"""Unit 73 Part B: say which lines are out of sync with the real speech, before and after the voice is made.

Pure logic on lists of numbers (seconds), so it is tested alone. run_episode.py gives it the lines, the speech the
detector hears (speech_vad) and, after align, what pyVideoTrans kept about each clip. Nothing here changes timing or text.
"""
LATE = 0.5
LONG_PAUSE = 1.0
MIN_MISSING = 0.8
MARGIN = 0.3
NO_SPEECH = 0.3
OVERFLOW = 0.5
DRIFT = 0.5
SEVERE = 1.0

def _inside(speech, lo, hi):
    return [(max(s, lo), min(e, hi)) for s, e in speech if e > lo and s < hi]

def audit_text(lines, speech):
    """lines: [(start, end)] seconds of the source; speech: [(start, end)] from the detector.
    Returns (per_line, missing): per_line[i] = {flags: [...], detail: {...}}; missing = [(start, end)] under no line."""
    per_line = []
    for i, (s, e) in enumerate(lines):
        flags, detail = [], {}
        runs = _inside(speech, s, e)
        if sum(b - a for a, b in runs) < NO_SPEECH:
            flags.append("noSpeech")
        else:
            lead = runs[0][0] - s
            if lead > LATE:
                flags.append("earlyStart")
                detail["earlyStart"] = round(lead, 2)
            gaps = [b[0] - a[1] for a, b in zip(runs, runs[1:])]
            if gaps and max(gaps) >= LONG_PAUSE:
                flags.append("longPause")
                detail["longPause"] = round(max(gaps), 2)
        prev_end = lines[i - 1][1] if i else 0.0
        for a, b in speech:
            if a < s - LATE and b > s and a >= prev_end - MARGIN:
                flags.append("lateStart")
                detail["lateStart"] = round(s - a, 2)
                break
        per_line.append({"flags": flags, "detail": detail})
    missing = []
    for a, b in speech:
        x = a
        for s, e in sorted(lines):
            if e + MARGIN <= x or s - MARGIN >= b:
                continue
            if s - MARGIN > x:
                missing.append([x, s - MARGIN])
            x = max(x, e + MARGIN)
        if x < b:
            missing.append([x, b])
    late = [lines[i][0] - MARGIN for i, p in enumerate(per_line) if "lateStart" in p["flags"]]
    return per_line, [(round(a, 2), round(b, 2)) for a, b in missing
                      if b - a >= MIN_MISSING and not any(abs(b - x) < 0.02 for x in late)]

def audit_mix(clips):
    """clips: one dict per line after align, in order: {window, clip, start, slot, silent, raw?}, all seconds except silent.
    window = the line's own span in the source, clip = the dub clip's length now, start = where the dub starts in the
    output, slot = the length of the video slot pyVideoTrans gave the line, silent = the clip is silence, raw = the
    clip's length before the speed-up (pyVideoTrans keeps it as dubb_time).
    Returns per-line {flags, detail}. A slot runs to the next line's start (task/_rate.py _prepare_data), so a clip
    longer than its window first uses the silence after the line: overflow says the voice talks on after the
    character stops (detail.overflow = clip - window). Only a clip longer than its slot moves the lines after it:
    detail.pushed (clip - slot, when OVERFLOW or more), and drift = start minus where the line's slot begins (the
    first start plus the slots before it) on the lines that follow. An overflow line also gets speedup (raw / clip) when
    it was sped up: about the cap means only shorter Khmer helps it, less means it is using the silence after the line."""
    out, expected = [], clips[0]["start"] if clips else 0.0
    for c in clips:
        flags, detail, row = [], {}, {}
        over = c["clip"] - c["window"]
        if over > OVERFLOW:
            flags.append("overflow")
            detail["overflow"] = round(over, 2)
            if c["clip"] - c["slot"] >= OVERFLOW:
                detail["pushed"] = round(c["clip"] - c["slot"], 2)
            if c.get("raw", 0) > c["clip"] + 0.05:
                row["speedup"] = round(c["raw"] / c["clip"], 2)
        drift = c["start"] - expected
        if abs(drift) > DRIFT:
            flags.append("drift")
            detail["drift"] = round(drift, 2)
        if c["silent"]:
            flags.append("silentUnderSpeech")
        out.append({"flags": flags, "detail": detail, **row})
        expected += c["slot"]
    return out

MIN_PIECE = 0.3
BREAKS = ".,!?;:。，！？；：、"

def drop_checked(missing, checked):
    """missing windows minus those inside a window that was transcribed and held no words (crying, "oh", laughter)."""
    return [(a, b) for a, b in missing if not any(c - 0.05 <= a and b <= d + 0.05 for c, d in checked)]

def earlier_starts(lines, per_line):
    """{index: new start} for lines flagged lateStart: the start goes back to where its speech began, never before
    the line before ends."""
    return {i: round(max(lines[i][0] - p["detail"]["lateStart"], lines[i - 1][1] if i else 0.0), 3)
            for i, p in enumerate(per_line) if "lateStart" in p["flags"]}

def pause_pieces(line, speech):
    """([(start, end)], [speech seconds]) for the pieces of one line cut at every pause of LONG_PAUSE or more inside
    it. A piece with under MIN_PIECE of speech is joined to its neighbour. The line itself when there is no cut."""
    s, e = line
    groups = []
    for r in _inside(speech, s, e):
        if groups and r[0] - groups[-1][-1][1] < LONG_PAUSE:
            groups[-1].append(r)
        else:
            groups.append([r])
    weight = lambda g: sum(b - a for a, b in g)
    while len(groups) > 1 and min(map(weight, groups)) < MIN_PIECE:
        k = min(range(len(groups)), key=lambda j: weight(groups[j]))
        lo = k - 1 if k else 0
        groups[lo] = groups[lo] + groups[lo + 1]
        del groups[lo + 1]
    if len(groups) < 2:
        return [(s, e)], [1.0]
    spans = [(s if i == 0 else g[0][0], e if i == len(groups) - 1 else g[-1][1]) for i, g in enumerate(groups)]
    return spans, [weight(g) for g in groups]

def split_text(text, weights):
    """text cut into len(weights) parts sized by weights. Each cut moves to the nearest break (punctuation or a space)
    within half a part, else it is a plain character cut. [text] when a part would come out empty."""
    n, total = len(text), sum(weights)
    if len(weights) < 2 or n < len(weights) or total <= 0:
        return [text]
    stops = [i + 1 for i, c in enumerate(text[:-1]) if c in BREAKS or c == " "]
    cuts, acc, prev = [], 0.0, 0
    for w in weights[:-1]:
        acc += w
        t = round(n * acc / total)
        near = min((p for p in stops if p > prev), key=lambda p: abs(p - t), default=t)
        cut = near if abs(near - t) <= n / (2 * len(weights)) else t
        cut = min(max(cut, prev + 1), n - 1)
        cuts.append(cut)
        prev = cut
    parts = [text[a:b].strip() for a, b in zip([0] + cuts, cuts + [n])]
    return parts if all(parts) else [text]

def is_severe(detail):
    """Whether a line is far enough off (SEVERE) to stop and ask the owner."""
    return any(abs(v) >= SEVERE for v in detail.values())

def report(lines, text_flags, missing, mix_flags=None):
    """The sync-report.json content. times are seconds of the source."""
    rows, counts, severe = [], {}, 0
    for i, (s, e) in enumerate(lines):
        flags = list(text_flags[i]["flags"]) + (list(mix_flags[i]["flags"]) if mix_flags else [])
        detail = {**text_flags[i]["detail"], **(mix_flags[i]["detail"] if mix_flags else {})}
        if not flags:
            continue
        for f in flags:
            counts[f] = counts.get(f, 0) + 1
        severe += is_severe(detail)
        speedup = {"speedup": mix_flags[i]["speedup"]} if mix_flags and "speedup" in mix_flags[i] else {}
        rows.append({"line": i + 1, "start": round(s, 2), "end": round(e, 2), "flags": flags, "detail": detail, **speedup})
    for a, b in missing:
        counts["missingSpeech"] = counts.get("missingSpeech", 0) + 1
        severe += (b - a) >= SEVERE
    return {"lines": len(lines), "counts": counts, "severe": severe, "flagged": rows,
            "missingSpeech": [{"start": a, "end": b} for a, b in missing]}

def summary(rep):
    """One sentence for the page, or '' when nothing is off."""
    n = sum(rep["counts"].values())
    if not n:
        return ""
    worst = f", {rep['severe']} over a second off" if rep["severe"] else ""
    return f"{n} sync flags in {rep['lines']} lines{worst} (see sync-report.json)"
