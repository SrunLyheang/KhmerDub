"""Two automatic helpers for the Translate stage.

1. chinese_variant: the owner does not have to know simplified from traditional; the transcript says which it is.
2. fix_lines: when the translation check is OFF (or always, with the local model: unit 122), DeepSeek or the local model rewrites the Khmer lines that are empty, have Thai/Chinese
   letters, or are spoken at RUSHED_RATIO times the part's usual pace (the same test as the page's "Rushed" flag,
   app/web/src/logic/flagged.ts, same limit, 2.0).
"""
import json
import re
import urllib.request
from statistics import median

import ai_genders

SIMPLIFIED = "们这个为说时来国会对与还后没点开关车长门问见话龙马鸟鱼书买卖电爱经应发现无样让从爷儿体边别习写听运远错热难"
TRADITIONAL = "們這個為說時來國會對與還後沒點開關車長門問見話龍馬鳥魚書買賣電愛經應發現無樣讓從爺兒體邊別習寫聽運遠錯熱難"
RUSHED_RATIO = 2.0  # Only lines ABOVE 2x; keep in step with flagged.ts
MIN_WINDOW_S, MIN_CLUSTERS, MIN_LINES = 0.8, 6, 8
TARGET_RATIO = 1.25
THAI = re.compile(r"[\u0900-\u109F぀-ヿ㐀-鿿豈-﫿가-힯]")  # Keep in step with run_episode.THAI

def chinese_variant(texts):
    """'zh-tw' when the text has more traditional-only characters than simplified-only ones, else 'zh-cn'."""
    s = "".join(texts)
    trad = sum(s.count(c) for c in set(TRADITIONAL) - set(SIMPLIFIED))
    simp = sum(s.count(c) for c in set(SIMPLIFIED) - set(TRADITIONAL))
    return "zh-tw" if trad > simp else "zh-cn"

def clusters(km):
    """Khmer letters without the marks that sit on them, spaces left out. Only compared with other lines of the same part."""
    n = sum(1 for c in km if not c.isspace() and not "឴" <= c <= "៓")
    return n - km.count("្")

def _density(start, end, km):
    secs = (end - start) / 1000
    n = clusters(km)
    return n / secs if secs >= MIN_WINDOW_S and n >= MIN_CLUSTERS else None

def problems(cues, kms):
    """{index: reason} for the lines to fix. cues: (start_ms, end_ms, source text); kms: the Khmer lines, same order."""
    out = {}
    dens = [_density(s, e, k) for (s, e, _), k in zip(cues, kms)]
    typical = median([d for d in dens if d is not None]) if sum(d is not None for d in dens) >= MIN_LINES else None
    for i, ((start, end, zh), km) in enumerate(zip(cues, kms)):
        if not km.strip():
            if re.search(r"\w", zh):
                out[i] = "it is empty"
        elif THAI.search(km):
            out[i] = "it has Thai or Chinese letters; write only Khmer script"
        elif typical and dens[i] is not None and dens[i] > RUSHED_RATIO * typical:
            nxt = cues[i + 1][0] if i + 1 < len(cues) else None
            if nxt is not None and clusters(km) / typical > (nxt - start) / 1000:
                secs = (end - start) / 1000
                out[i] = f"it is spoken {dens[i] / typical:.1f}x faster than the usual line; make it clearly shorter " \
                         f"(about {max(4, int(typical * secs * TARGET_RATIO))} Khmer letters or fewer)"
    return out

def fix_lines(key, cues, kms, bad, glossary="", style="", ask=ai_genders.post):
    """Ask DeepSeek for new Khmer for the lines in `bad` ({index: reason}); returns {index: text} for the usable answers.
    Thai/Chinese letters and empty answers are never usable. One call per 40 lines."""
    done = {}
    idx = sorted(bad)
    for k in range(0, len(idx), 40):
        chunk = idx[k:k + 40]
        asked = "\n".join(
            f"{i + 1}. {cues[i][2]}  | before: {cues[i - 1][2] if i else '-'} | after: {cues[i + 1][2] if i + 1 < len(cues) else '-'}"
            f"  | current Khmer: {kms[i] or '(empty)'}  | problem: {bad[i]}" for i in chunk)
        messages = [
            {"role": "system", "content": f"You translate subtitle lines of a drama into Khmer for dubbing.\n\n{style}\n\n"
             f"GLOSSARY (always use these Khmer terms):\n{glossary or '(none)'}\n\n"
             'Answer with one JSON object: {"km": {"<line number>": "<Khmer>", ...}}, one entry per line asked, Khmer script only.'},
            {"role": "user", "content": f"Write new Khmer for these lines (the neighbours are only context):\n{asked}"}]
        try:
            km = json.loads(ask(key, messages)).get("km", {})
        except (ValueError, AttributeError):
            continue
        except RuntimeError:  # Key, balance or connection: the later chunks would fail too, but keep the paid-for ones
            if not done:
                raise
            break
        for i in chunk:
            text = re.sub(r"\s+", " ", str(km.get(str(i + 1), ""))).strip()
            if text and not THAI.search(text):
                done[i] = text
    return done

LOCAL_TIMEOUT_S = 300

def local_ask(url, model, opener=urllib.request.urlopen):
    """Unit 122: an `ask(key, messages)` for fix_lines that calls the local model (Ollama's OpenAI API at `url`) instead
    of DeepSeek. No key. Raises RuntimeError with a plain reason, like ai_genders.post."""
    endpoint = url.rstrip("/") + "/chat/completions"

    def ask(_key, messages):
        body = json.dumps({"model": model, "temperature": 0, "response_format": {"type": "json_object"},
                           "messages": messages}).encode("utf-8")
        req = urllib.request.Request(endpoint, data=body, headers={"Content-Type": "application/json"})
        try:
            with opener(req, timeout=LOCAL_TIMEOUT_S) as r:
                return json.loads(r.read())["choices"][0]["message"]["content"]
        except Exception as e:  # Noqa: BLE001 - connection, timeout, HTTP or a bad answer: the same to the user
            raise RuntimeError(f"the local model ({model}) did not answer: {type(e).__name__}") from None
    return ask
