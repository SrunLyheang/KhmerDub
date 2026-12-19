"""Unit 102, auto voice speed: one Edge rate per movie, picked from the Khmer text before any voice is made.

A line "runs over" when its estimated voice is longer than the time until the next line starts, plus the steady-voice
overlap. The pick is the slowest step at which few enough lines run over.
"""
import re

MS_PER_LETTER = 125
OVERRUN_MS = 300
MAX_OVER_SHARE = 0.2
STEPS = (0, 5, 10, 15, 20)

def letters(text):
    """Letters only, so spaces and punctuation do not count as speech."""
    return len(re.sub(r"[\s\W_]", "", str(text)))

def over_share(lines, pct):
    """Share of the non-empty lines whose estimated voice at pct runs past its slot + OVERRUN_MS (the slot ends where
    the next spoken line starts)."""
    spoken = [(s, e, letters(t)) for s, e, t in lines if letters(t)]
    over = sum(k * MS_PER_LETTER / (1 + pct / 100) > (spoken[i + 1][0] if i + 1 < len(spoken) else e) - s + OVERRUN_MS
               for i, (s, e, k) in enumerate(spoken))
    return over / len(spoken) if spoken else 0.0

def pick_rate(lines):
    """lines: (start_ms, end_ms, text) in order. The slowest step in STEPS with at most MAX_OVER_SHARE running over,
    else the fastest."""
    return next((p for p in STEPS if over_share(lines, p) <= MAX_OVER_SHARE), STEPS[-1])
