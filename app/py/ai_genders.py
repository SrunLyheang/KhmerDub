"""One DeepSeek JSON call (`post`), used by auto_fix.py to fix lines read from the screen.

Unit 140 removed the AI speaker guess that lived here: DeepSeek thought for minutes by default, timed out at 60 s on
every long part and was sure of 0 lines on the ones it answered. The owner's gender marks (genders.json) still apply
in voices_stage. Old ai-genders.json files in jobs/ are left alone. The key goes only in the Authorization header:
never printed.

Importing this file needs no pyVideoTrans and no network.
"""
import json
import urllib.error
import urllib.request

API_URL = "https://api.deepseek.com/chat/completions"
MODEL = "deepseek-v4-flash"  # Keep in step with app/src/posting/advisor.ts MODEL
TIMEOUT_S = 60

def post(key, messages):
    """One JSON-mode call; returns the answer text. Raises RuntimeError with a plain reason (never the key)."""
    body = json.dumps({"model": MODEL, "temperature": 0, "response_format": {"type": "json_object"},
                       "messages": messages}).encode("utf-8")
    req = urllib.request.Request(API_URL, data=body, headers={"Authorization": f"Bearer {key}",
                                                              "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
            return json.loads(r.read())["choices"][0]["message"]["content"]
    except urllib.error.HTTPError as e:
        raise RuntimeError({401: "DeepSeek refused the key", 402: "the DeepSeek account has no balance"}.get(
            e.code, f"DeepSeek answered {e.code}")) from None
    except (urllib.error.URLError, TimeoutError):
        raise RuntimeError("no internet, or DeepSeek did not answer in time") from None
