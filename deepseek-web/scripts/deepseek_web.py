#!/usr/bin/env python3
"""One DeepSeek Web Tools request. Read the question from stdin, print JSON."""

import argparse
import http.client
import json
import os
import sys
from urllib.parse import urlsplit


class WebError(Exception):
    """Safe to display without including request contents or credentials."""


def request_body(mode, question):
    question = question.strip()
    if not question:
        raise WebError("Supply a question on stdin.")
    if mode == "read" and not any(
        s in question.lower() for s in ("https://", "http://")
    ):
        raise WebError("Include a public HTTP(S) URL in the question.")
    return {
        "model": "deepseek-flash",
        "messages": [{"role": "user", "content": question}],
        "tools": [
            {"type": "deepseek_read_url" if mode == "read" else "deepseek_web_search"}
        ],
        "thinking": {"type": "enabled" if mode == "research" else "disabled"},
        "stream": False,
    }


def web_url(value):
    if not isinstance(value, str) or any(c.isspace() or ord(c) < 32 for c in value):
        return None
    try:
        url = urlsplit(value)
        if (
            url.scheme in ("http", "https")
            and url.hostname
            and url.username is None
            and (url.port is None or url.port > 0)
        ):
            return value
    except ValueError:
        pass  # Invalid IPv6 literal or port
    return None


def summarize(response):
    choice = response["choices"][0]
    message = choice["message"]
    finish = choice.get("finish_reason")
    if finish == "content_filter":
        raise WebError("DeepSeek filtered the answer.")
    answer = message.get("content")
    if not isinstance(answer, str) or not answer.strip():
        if finish == "length":
            raise WebError(
                "The output limit was reached before an answer was returned."
            )
        raise WebError("DeepSeek returned no answer.")

    # Never forward raw server steps. A step may contain reasoning or a page signature.
    steps = []
    returned_urls = set()
    for step in message.get("server_tool_calls") or []:
        for call in step.get("calls") or []:
            action = call.get("action") or {}
            item = {"action": action.get("type"), "status": call.get("status")}
            if item["action"] == "search":
                sources = call.get("sources") or []
                item["result_count"] = len(sources)
                urls = [source.get("url") for source in sources]
            elif item["action"] in ("open_page", "read_link", "find_in_page"):
                item["url"] = web_url(action.get("url"))
                urls = [item["url"], (call.get("page") or {}).get("url")]
            else:
                continue
            if item["status"] == "completed":
                returned_urls.update(url for url in urls if web_url(url))
            if call.get("error"):
                item["error"] = call["error"].get("code")
            steps.append(item)

    citations = []
    for note in message.get("annotations") or []:
        if note.get("type") != "url_citation":
            continue
        ref = note.get("url_citation") or {}
        url = web_url(ref.get("url"))
        if not url or url not in returned_urls:
            continue
        citation = {"url": url, "title": ref.get("title") or url}
        start, end = ref.get("start_index"), ref.get("end_index")
        # Offsets are Unicode code points. Keep the original answer untrimmed.
        if type(start) is int and type(end) is int and 0 <= start < end <= len(answer):
            citation.update(start_index=start, end_index=end)
        citations.append(citation)
    return {
        "answer": answer,
        "finish_reason": finish,
        "web_used": any(step["status"] == "completed" for step in steps),
        "steps": steps,
        "citations": citations,
    }


def query(body, key):
    # One fixed HTTPS origin. Do not follow redirects or retry billable calls.
    connection = http.client.HTTPSConnection("api.deepseek.com", timeout=120)
    try:
        connection.request(
            "POST",
            "/chat/completions",
            json.dumps(body).encode("utf-8"),
            {"Content-Type": "application/json", "Authorization": "Bearer " + key},
        )
        response = connection.getresponse()
        if response.status != 200:
            reason = {
                401: "check DEEPSEEK_API_KEY in Minis settings",
                402: "insufficient balance",
                429: "rate limit reached",
            }.get(response.status, "request failed")
            raise WebError(f"DeepSeek HTTP {response.status} ({reason}).")
        return json.load(response)
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("search", "read", "research"))
    args = parser.parse_args()
    key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
    if not key:
        sys.exit("Set DEEPSEEK_API_KEY in Minis environment variables.")
    try:
        body = request_body(args.mode, sys.stdin.read())
        result = summarize(query(body, key))
    except (OSError, http.client.HTTPException):
        sys.exit("DeepSeek connection failed or timed out.")
    except (KeyError, IndexError, TypeError, AttributeError, ValueError):
        sys.exit("Unexpected DeepSeek response or invalid text encoding.")
    except WebError as error:
        sys.exit(str(error))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
