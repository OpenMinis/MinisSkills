import json
import unittest

from deepseek_web import WebError, request_body, summarize, web_url


def completion(answer, calls=(), annotations=(), finish="stop"):
    message = {
        "content": answer,
        "server_tool_calls": [{"calls": calls, "reasoning_content": "private"}],
        "annotations": annotations,
    }
    return {"choices": [{"message": message, "finish_reason": finish}]}


class WebToolsTest(unittest.TestCase):
    def test_modes(self):
        for mode, tool, thinking in [
            ("search", "deepseek_web_search", "disabled"),
            ("research", "deepseek_web_search", "enabled"),
            ("read", "deepseek_read_url", "disabled"),
        ]:
            with self.subTest(mode=mode):
                question = "What changed at https://example.org/?a=1&b=2"
                body = request_body(mode, question)
                self.assertEqual(
                    body["messages"], [{"role": "user", "content": question}]
                )
                self.assertEqual(body["thinking"], {"type": thinking})
                self.assertEqual(body["tools"], [{"type": tool}])
                self.assertNotIn("tool_choice", body)
                self.assertNotIn("web_search_options", body)

    def test_missing_input(self):
        with self.assertRaises(WebError):
            request_body("read", "Summarize it.")
        with self.assertRaises(WebError):
            request_body("search", "   ")

    def test_mixed_results_and_code_point_offsets(self):
        text = " 🐋 title"
        ref = {"url": "https://example.org/", "start_index": 3, "end_index": 8}
        ok = {
            "status": "completed",
            "signature": "private",
            "action": {"type": "read_link", "url": ref["url"]},
        }
        failed = {
            "status": "failed",
            "error": {"code": "unavailable"},
            "action": {"type": "read_link", "url": "https://example.net/"},
        }
        result = summarize(
            completion(
                text,
                [ok, failed],
                [
                    {"type": "url_citation", "url_citation": ref},
                    {
                        "type": "url_citation",
                        "url_citation": {"url": "javascript:void(0)"},
                    },
                ],
            )
        )
        self.assertTrue(result["web_used"])
        self.assertEqual(result["steps"][1]["error"], "unavailable")
        self.assertNotIn("private", json.dumps(result))
        self.assertEqual(len(result["citations"]), 1)
        citation = result["citations"][0]
        self.assertEqual(
            result["answer"][citation["start_index"] : citation["end_index"]], "title"
        )

    def test_no_search_and_failed_search(self):
        self.assertFalse(summarize(completion("From memory"))["web_used"])
        failed = {"status": "failed", "action": {"type": "search"}}
        self.assertFalse(summarize(completion("No results", [failed]))["web_used"])

    def test_empty_search_and_truncated_answer(self):
        search = {"status": "completed", "action": {"type": "search"}, "sources": []}
        result = summarize(completion("Partial", [search], finish="length"))
        self.assertEqual(result["finish_reason"], "length")
        self.assertEqual(result["steps"][0]["result_count"], 0)
        self.assertEqual(result["citations"], [])

    def test_no_visible_answer(self):
        for reason in ("length", "content_filter", "stop"):
            with self.subTest(reason=reason), self.assertRaises(WebError):
                summarize(completion("", finish=reason))

    def test_only_cite_successful_results(self):
        urls = ["https://example.org/", "https://example.net/", "https://example.com/"]
        notes = [{"type": "url_citation", "url_citation": {"url": url}} for url in urls]
        ok = {"status": "completed", "action": {"type": "read_link", "url": urls[0]}}
        failed = {"status": "failed", "action": {"type": "read_link", "url": urls[1]}}
        search = {
            "status": "completed",
            "action": {"type": "search"},
            "sources": [{"url": urls[2]}],
        }
        for calls, expected in [
            ([], []),
            ([ok, failed], [urls[0]]),
            ([search], [urls[2]]),
            ([dict(search, sources=[])], []),
        ]:
            with self.subTest(calls=calls):
                result = summarize(completion("Answer", calls, notes))
                self.assertEqual([c["url"] for c in result["citations"]], expected)

    def test_unknown_action_and_malformed_urls(self):
        unknown = {"action": {"type": "other"}, "status": "completed"}
        self.assertFalse(summarize(completion("Answer", [unknown]))["web_used"])
        for url in [
            "https://a b/",
            "https://example.org:bad/",
            "https://x/\ny",
            "file:///tmp/page",
            "https://me:secret@example.net/",
        ]:
            with self.subTest(url=url):
                self.assertIsNone(web_url(url))


if __name__ == "__main__":
    unittest.main()
