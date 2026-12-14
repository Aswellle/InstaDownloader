"""请求层安全边界测试：重定向 Cookie 隔离、响应上限、错误分类。

全部使用 127.0.0.1 上的临时 HTTP fixture，不访问 Instagram 或任何外部站点。
"""

import gzip
import http.server
import os
import sys
import threading
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from igclient import (  # noqa: E402
    IgClient,
    WorkerError,
    _extract_embed_media,
    _media_node_to_item,
)
from provider import InstagramProvider, _visibility  # noqa: E402


class _FixtureHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):  # noqa: N802
        self.server.requests.append(
            {
                "path": self.path,
                "cookie": self.headers.get("Cookie"),
                "range": self.headers.get("Range"),
            }
        )
        self.server.responder(self)

    def log_message(self, *_args):  # noqa: ANN002
        pass


class FixtureServer:
    def __init__(self, responder):
        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _FixtureHandler)
        self.httpd.responder = responder
        self.httpd.requests = []
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    @property
    def url(self):
        host, port = self.httpd.server_address
        return f"http://{host}:{port}"

    @property
    def requests(self):
        return self.httpd.requests

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_exc):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=3)


def _respond(status, body=b"", headers=None, chunks=None):
    def responder(handler):
        handler.send_response(status)
        default = {
            "Content-Type": "application/json",
            "Content-Length": str(len(body)),
            "Connection": "close",
        }
        if chunks is not None:
            default.pop("Content-Length", None)
            default["Transfer-Encoding"] = "chunked"
        for key, value in (headers or {}).items():
            default[key] = value
        for key, value in default.items():
            handler.send_header(key, value)
        handler.end_headers()
        if chunks is not None:
            for chunk in chunks:
                handler.wfile.write(f"{len(chunk):x}\r\n".encode() + chunk + b"\r\n")
            handler.wfile.write(b"0\r\n\r\n")
        else:
            handler.wfile.write(body)

    return responder


def _redirect(location):
    def responder(handler):
        handler.send_response(302)
        handler.send_header("Location", location)
        handler.send_header("Content-Length", "0")
        handler.send_header("Connection", "close")
        handler.end_headers()

    return responder


class TestRedirectCookieIsolation(unittest.TestCase):
    def _client(self):
        client = IgClient()
        client._throttle = lambda: None
        client._sleep_with_deadline = lambda _seconds: None
        return client

    def test_malformed_request_url_is_a_stable_error(self):
        client = self._client()
        with self.assertRaises(WorkerError) as ctx:
            client.http_get("http://[::1", retries=0)
        self.assertEqual(ctx.exception.code, "E_INVALID_URL")

    def test_session_cookie_never_crosses_origin(self):
        with FixtureServer(_respond(200, b'{"ok":true}')) as other:
            with FixtureServer(_redirect(other.url + "/final")) as origin:
                client = self._client()
                client.set_session("sessionid=secret")
                with self.assertRaises(WorkerError) as ctx:
                    client.http_get(origin.url + "/start", with_session=True, retries=0)
                self.assertEqual(ctx.exception.code, "E_IG_REDIRECT_BLOCKED")
                # A 可以收到会话（它是会话端点本身）；B 绝不能收到。
                self.assertIn("sessionid=secret", origin.requests[0]["cookie"] or "")
                self.assertEqual(other.requests, [])

    def test_public_request_never_sends_cookie(self):
        with FixtureServer(_respond(200, b'{"ok":true}')) as server:
            client = self._client()
            client.set_session("sessionid=secret")
            client.http_get(server.url + "/public", with_session=False, retries=0)
            self.assertIsNone(server.requests[0]["cookie"])

    def test_redirect_target_with_userinfo_is_rejected(self):
        with FixtureServer(_respond(200, b'{"ok":true}')) as server:
            target = server.url.replace("http://", "http://" + "user" + ":" + "x" + "@") + "/final"
            server.httpd.responder = _redirect(target)
            client = self._client()
            with self.assertRaises(WorkerError) as ctx:
                client.http_get(server.url + "/start", retries=0)
            self.assertEqual(ctx.exception.code, "E_IG_REDIRECT_BLOCKED")
            self.assertEqual(len(server.requests), 1)

    def test_same_origin_redirect_rebuilds_headers(self):
        with FixtureServer(_respond(200, b'{"ok":true}')) as server:
            def responder(handler):
                if handler.path == "/start":
                    handler.send_response(302)
                    handler.send_header("Location", "/middle")
                    handler.send_header("Content-Length", "0")
                    handler.send_header("Connection", "close")
                    handler.end_headers()
                    return
                if handler.path == "/middle":
                    handler.send_response(302)
                    handler.send_header("Location", "/final")
                    handler.send_header("Content-Length", "0")
                    handler.send_header("Connection", "close")
                    handler.end_headers()
                    return
                body = b'{"ok":true}'
                handler.send_response(200)
                handler.send_header("Content-Length", str(len(body)))
                handler.send_header("Connection", "close")
                handler.end_headers()
                handler.wfile.write(body)

            server.httpd.responder = responder
            client = self._client()
            client.set_session("sessionid=secret")
            status, body = client.http_get(server.url + "/start", with_session=True, retries=0)
            self.assertEqual(status, 200)
            self.assertEqual(body, b'{"ok":true}')
            self.assertEqual(len(server.requests), 3)
            for request in server.requests:
                self.assertEqual(request["cookie"], "sessionid=secret")

    def test_redirect_loop_is_bounded(self):
        with FixtureServer(_redirect("/loop")) as server:
            client = self._client()
            with self.assertRaises(WorkerError) as ctx:
                client.http_get(server.url + "/loop", retries=0)
            self.assertEqual(ctx.exception.code, "E_IG_REDIRECT_BLOCKED")
            self.assertLessEqual(len(server.requests), 6)


class TestResponseLimits(unittest.TestCase):
    def _client(self):
        client = IgClient()
        client._throttle = lambda: None
        client._sleep_with_deadline = lambda _seconds: None
        return client

    def test_chunked_body_over_limit(self):
        with FixtureServer(_respond(200, chunks=[b"a" * 60, b"b" * 60])) as server:
            with self.assertRaises(WorkerError) as ctx:
                self._client().http_get(server.url, max_bytes=100, retries=0)
            self.assertEqual(ctx.exception.code, "E_RESPONSE_TOO_LARGE")

    def test_gzip_decompressed_body_over_limit(self):
        payload = gzip.compress(b"a" * 200_000)
        with FixtureServer(
            _respond(200, payload, headers={"Content-Encoding": "gzip"})
        ) as server:
            with self.assertRaises(WorkerError) as ctx:
                self._client().http_get(server.url, max_bytes=1000, retries=0)
            self.assertEqual(ctx.exception.code, "E_RESPONSE_TOO_LARGE")

    def test_gzip_within_limit_is_decoded(self):
        payload = gzip.compress(b'{"ok":true}')
        with FixtureServer(
            _respond(200, payload, headers={"Content-Encoding": "gzip"})
        ) as server:
            status, body = self._client().http_get(server.url, max_bytes=1024, retries=0)
            self.assertEqual(status, 200)
            self.assertEqual(body, b'{"ok":true}')


class TestHttpStatusMapping(unittest.TestCase):
    def _client(self):
        client = IgClient()
        client._throttle = lambda: None
        client._sleep_with_deadline = lambda _seconds: None
        return client

    def test_429_stops_immediately_and_keeps_retry_after(self):
        with FixtureServer(_respond(429, b"slow", headers={"Retry-After": "7"})) as server:
            with self.assertRaises(WorkerError) as ctx:
                self._client().http_get(server.url, retries=2)
            self.assertEqual(ctx.exception.code, "E_IG_RATE_LIMIT")
            self.assertEqual(ctx.exception.retry_after_ms, 7000)
            self.assertEqual(len(server.requests), 1)

    def test_5xx_retries_are_bounded(self):
        with FixtureServer(_respond(503, b"down")) as server:
            with self.assertRaises(WorkerError) as ctx:
                self._client().http_get(server.url, retries=2)
            self.assertEqual(ctx.exception.code, "E_NETWORK")
            self.assertEqual(len(server.requests), 3)

    def test_unknown_4xx_has_explicit_code(self):
        with FixtureServer(_respond(418, b"teapot")) as server:
            with self.assertRaises(WorkerError) as ctx:
                self._client().http_get(server.url, retries=0)
            self.assertEqual(ctx.exception.code, "E_HTTP_ERROR")
            self.assertEqual(ctx.exception.http_status, 418)


class TestOperationBudget(unittest.TestCase):
    def test_request_budget_is_exhausted(self):
        client = IgClient()
        with client.operation(max_requests=1, deadline_seconds=10):
            client._reserve_request()
            with self.assertRaises(WorkerError) as ctx:
                client._reserve_request()
        self.assertEqual(ctx.exception.code, "E_REQUEST_BUDGET")

    def test_deadline_is_enforced(self):
        client = IgClient()
        with client.operation(max_requests=5, deadline_seconds=0.01):
            import time
            time.sleep(0.02)
            with self.assertRaises(WorkerError) as ctx:
                client._reserve_request()
        self.assertEqual(ctx.exception.code, "E_REQUEST_DEADLINE")


class TestProfileVisibility(unittest.TestCase):
    def test_visibility_fails_closed(self):
        self.assertEqual(_visibility({"is_private": True}), "private")
        self.assertEqual(_visibility({"is_private": False}), "public")
        self.assertEqual(_visibility({}), "unknown")
        self.assertEqual(_visibility({"is_private": "false"}), "unknown")

    def test_provider_rejects_unknown_visibility(self):
        provider = InstagramProvider()

        class FakeClient:
            def operation(self, **_kwargs):
                import contextlib
                return contextlib.nullcontext()

            def web_profile(self, _username):
                return {"id": "1", "username": "x", "is_private": None}

        provider.client = FakeClient()
        with self.assertRaises(WorkerError) as ctx:
            provider.get_user("x")
        self.assertEqual(ctx.exception.code, "E_IG_VISIBILITY_UNKNOWN")

    def test_provider_rejects_private_visibility(self):
        provider = InstagramProvider()

        class FakeClient:
            def operation(self, **_kwargs):
                import contextlib
                return contextlib.nullcontext()

            def web_profile(self, _username):
                return {"id": "1", "username": "x", "is_private": True}

        provider.client = FakeClient()
        with self.assertRaises(WorkerError) as ctx:
            provider.get_user("x")
        self.assertEqual(ctx.exception.code, "E_IG_PRIVATE")


class TestFallbackStateMachine(unittest.TestCase):
    def test_rate_limit_does_not_trigger_fallback(self):
        provider = InstagramProvider()
        calls = []

        class FakeClient:
            def operation(self, **_kwargs):
                import contextlib
                return contextlib.nullcontext()

            def post_embed_media(self, _shortcode):
                calls.append("embed")
                raise WorkerError("E_IG_RATE_LIMIT", "slow down")

            def media_info(self, _media_id):
                calls.append("media")
                raise AssertionError("must not fallback after 429")

            def post_page_fallback(self, _shortcode, tried_captioned_embed=False):
                calls.append("fallback")
                raise AssertionError("must not fallback after 429")

        provider.client = FakeClient()
        with self.assertRaises(WorkerError) as ctx:
            provider.resolve_post("ABC")
        self.assertEqual(ctx.exception.code, "E_IG_RATE_LIMIT")
        self.assertEqual(calls, ["embed"])

    def test_network_error_does_not_trigger_fallback(self):
        provider = InstagramProvider()
        calls = []

        class FakeClient:
            def operation(self, **_kwargs):
                import contextlib
                return contextlib.nullcontext()

            def post_embed_media(self, _shortcode):
                calls.append("embed")
                raise WorkerError("E_NETWORK", "offline")

            def media_info(self, _media_id):
                calls.append("media")
                raise AssertionError("must not fallback after network error")

            def post_page_fallback(self, _shortcode, tried_captioned_embed=False):
                calls.append("fallback")
                raise AssertionError("must not fallback after network error")

        provider.client = FakeClient()
        with self.assertRaises(WorkerError) as ctx:
            provider.resolve_post("ABC")
        self.assertEqual(ctx.exception.code, "E_NETWORK")
        self.assertEqual(calls, ["embed"])

    def test_parse_failure_falls_back_to_media_then_page(self):
        provider = InstagramProvider()
        calls = []
        fallback_flags = []

        class FakeClient:
            def operation(self, **_kwargs):
                import contextlib
                return contextlib.nullcontext()

            def post_embed_media(self, _shortcode):
                calls.append("embed")
                raise WorkerError("E_PARSE_FAILED", "no context")

            def media_info(self, _media_id):
                calls.append("media")
                raise WorkerError("E_PARSE_FAILED", "no media")

            def post_page_fallback(self, shortcode, tried_captioned_embed=False):
                calls.append("fallback")
                fallback_flags.append(tried_captioned_embed)
                return {
                    "username": "x",
                    "full_name": "",
                    "avatar": "",
                    "caption": "",
                    "items": [
                        {
                            "id": "1",
                            "type": "image",
                            "url": "https://cdn.example/a.jpg",
                            "thumb_url": "https://cdn.example/a.jpg",
                            "width": None,
                            "height": None,
                            "duration": None,
                            "taken_at": None,
                        }
                    ],
                }

        provider.client = FakeClient()
        result = provider.resolve_post("ABC")
        self.assertEqual(result["items"][0]["url"], "https://cdn.example/a.jpg")
        self.assertEqual(calls, ["embed", "media", "fallback"])
        self.assertEqual(fallback_flags, [True])


class TestDuplicateEndpointProtection(unittest.TestCase):
    def test_page_fallback_does_not_request_embed_context_again(self):
        calls = []

        class Client(IgClient):
            def post_embed_media(self, _shortcode):
                raise AssertionError("post_embed_media must be called only by resolve_post")

            def http_get(self, url, *args, **kwargs):
                calls.append(url)
                return 200, b'{"thumbnail_url": ""}'

            def get_html_as_crawler(self, url):
                calls.append(url)
                return (
                    '<img class="EmbeddedMediaImage" '
                    'src="https://cdn.example/a.jpg">'
                )

        client = Client()
        result = client.post_page_fallback("ABC")
        self.assertEqual(result["items"][0]["url"], "https://cdn.example/a.jpg")
        self.assertEqual(
            len([u for u in calls if "/embed/captioned/" in u]),
            1,
            "the same embed endpoint must not be requested twice",
        )

        calls.clear()
        client.post_page_fallback("ABC", tried_captioned_embed=True)
        self.assertEqual(
            [u for u in calls if "/embed/captioned/" in u],
            [],
            "resolve_post already fetched the captioned embed page",
        )


class TestMediaOrderingAndStableId(unittest.TestCase):
    def test_mixed_carousel_order_is_preserved(self):
        html = (
            '<img class="EmbeddedMediaImage" src="https://cdn.example/a.jpg">'
            '<video src="https://cdn.example/b.mp4" poster="https://cdn.example/b.jpg"></video>'
            '<img class="EmbeddedMediaImage" src="https://cdn.example/c.jpg">'
        )
        emb = _extract_embed_media(html)
        self.assertEqual(
            [(item["type"], item["url"], item["thumb"]) for item in emb["items"]],
            [
                ("image", "https://cdn.example/a.jpg", "https://cdn.example/a.jpg"),
                ("video", "https://cdn.example/b.mp4", "https://cdn.example/b.jpg"),
                ("image", "https://cdn.example/c.jpg", "https://cdn.example/c.jpg"),
            ],
        )

    def test_media_id_without_source_id_is_stable(self):
        node = {
            "is_video": False,
            "display_url": "https://cdn.example/a.jpg",
            "display_resources": [],
        }
        first = _media_node_to_item(node)
        second = _media_node_to_item(dict(node))
        self.assertTrue(first["id"].startswith("media-"))
        self.assertEqual(first["id"], second["id"])

    def test_non_http_media_url_is_rejected(self):
        node = {
            "is_video": True,
            "video_url": "javascript:alert(1)",
            "display_url": "https://cdn.example/thumb.jpg",
        }
        self.assertIsNone(_media_node_to_item(node))


if __name__ == "__main__":
    unittest.main()
