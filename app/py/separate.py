"""Unit 143: separate the vocals of one chunk, in its own process.

    python separate.py <input.wav> <vocal.wav> <instrument.wav> <uvr_models>

run_episode.separate_vocals runs this once per 10-minute chunk with a timeout. pyVideoTrans's own path runs the same
vocal_bgm in a multiprocessing.Pool, and when that worker died the pool replaced it and the run waited forever.
Here a crash is just a non-zero exit code. Exit 0 only when both tracks were written.
"""
import os
import sys
from pathlib import Path

PYVT_DIR = (Path(__file__).resolve().parent / ".." / ".." / "pyvideotrans").resolve()

def main(argv, vocal_bgm=None):
    if len(argv) != 4:
        print("usage: separate.py <input.wav> <vocal.wav> <instrument.wav> <uvr_models>", file=sys.stderr)
        return 2
    src, vocal, instrument, uvr_models = argv
    if vocal_bgm is None:
        os.chdir(PYVT_DIR)
        sys.path.insert(0, str(PYVT_DIR))
        from videotrans.process._audio_separate import vocal_bgm
    ok, err = vocal_bgm(input_file=src, vocal_file=vocal, instr_file=instrument, uvr_models=uvr_models)
    written = all(Path(f).is_file() and Path(f).stat().st_size > 0 for f in (vocal, instrument))
    if ok and written:
        return 0
    print(err or "separation wrote no tracks", file=sys.stderr)
    return 1

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
