import json
import unittest

import auto_fix

KM = "សួស្តីអ្នកទាំងអស់គ្នា"

class AutoFixTest(unittest.TestCase):
    def test_variant(self):
        self.assertEqual(auto_fix.chinese_variant(["我們這個時候來了"]), "zh-tw")
        self.assertEqual(auto_fix.chinese_variant(["我们这个时候来了"]), "zh-cn")
        self.assertEqual(auto_fix.chinese_variant(["你好"]), "zh-cn")

    def cues(self, n=10):
        return [(i * 2000, i * 2000 + 2000, "你好吗") for i in range(n)]

    def test_problems(self):
        cues = self.cues()
        kms = [KM] * 10
        kms[1], kms[2] = "", KM + "ไทย"
        kms[3] = KM * 6
        kms[4] = KM * 2
        bad = auto_fix.problems(cues, kms)
        self.assertEqual(sorted(bad), [1, 2, 3])
        self.assertIn("empty", bad[1])
        self.assertIn("Thai", bad[2])
        self.assertIn("faster", bad[3])

    def test_fix_skips_unusable(self):
        cues, kms = self.cues(3), ["", "", KM]
        ask = lambda key, m: json.dumps({"km": {"1": KM, "2": "ไทย"}})
        self.assertEqual(auto_fix.fix_lines("k", cues, kms, {0: "it is empty", 1: "it is empty"}, ask=ask), {0: KM})

    def test_fix_keeps_earlier_chunks_when_a_later_call_fails(self):
        cues, calls = self.cues(50), []

        def ask(key, m):  # The first chunk (40 lines) answers, the second call fails like a timeout
            calls.append(1)
            if len(calls) > 1:
                raise RuntimeError("timeout")
            return json.dumps({"km": {str(i + 1): KM for i in range(40)}})
        fixed = auto_fix.fix_lines("k", cues, [""] * 50, {i: "it is empty" for i in range(50)}, ask=ask)
        self.assertEqual(sorted(fixed), list(range(40)))
        with self.assertRaises(RuntimeError):  # Nothing usable at all: the caller still hears why
            auto_fix.fix_lines("k", cues, [""] * 50, {0: "it is empty"}, ask=lambda k, m: (_ for _ in ()).throw(RuntimeError("no key")))

if __name__ == "__main__":
    unittest.main()

class LocalAsk(unittest.TestCase):
    """Unit 122: the same rewrite, asked of the local model (Ollama's OpenAI API), no key."""

    def test_posts_to_chat_completions_with_the_model_and_json_mode(self):
        sent = {}

        def fake_open(req, timeout):
            sent["url"], sent["body"], sent["timeout"] = req.full_url, json.loads(req.data), timeout
            class R:
                def __enter__(s): return s
                def __exit__(s, *a): return False
                def read(s): return json.dumps({"choices": [{"message": {"content": '{"km": {}}'}}]}).encode()
            return R()

        ask = auto_fix.local_ask("http://localhost:11434/v1/", "gemma3:12b", opener=fake_open)
        self.assertEqual(ask(None, [{"role": "user", "content": "x"}]), '{"km": {}}')
        self.assertEqual(sent["url"], "http://localhost:11434/v1/chat/completions")
        self.assertEqual(sent["body"]["model"], "gemma3:12b")
        self.assertEqual(sent["body"]["response_format"], {"type": "json_object"})
        self.assertGreaterEqual(sent["timeout"], 120)

    def test_a_failed_call_is_a_plain_runtime_error(self):
        def down(req, timeout):
            raise OSError("Connection refused")
        with self.assertRaisesRegex(RuntimeError, "local model"):
            auto_fix.local_ask("http://h/v1", "m", opener=down)(None, [])

    def test_fix_lines_works_with_the_local_ask(self):
        cues = [(0, 2000, "你好"), (2000, 4000, "再见")]
        ask = lambda key, messages: json.dumps({"km": {"2": "លាហើយ"}})
        self.assertEqual(auto_fix.fix_lines(None, cues, ["សួស្តី", ""], {1: "it is empty"}, ask=ask), {1: "លាហើយ"})
