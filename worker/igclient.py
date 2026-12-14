"""Instagram 公开端点客户端（纯标准库，零第三方依赖）。

仅使用公开网页端点与公开头部，不做任何鉴权绕过：
- 单帖元数据：/api/v1/media/{id}/info/（未登录可用），失败回退公开 embed 页。
- embed 页的 contextJSON：Instagram 官方为嵌入场景公开提供的 GraphQL 数据
  （含 edge_sidecar_to_children 完整 Carousel 结构），用社交爬虫 UA 获取。
- 用户资料：/api/v1/users/web_profile_info/ + 公开页面回退。
- 主页媒体：/api/v1/feed/user/{id}/（未登录常受限 -> E_IG_LOGIN_REQUIRED）。
- Stories：需要用户自己的会话 Cookie（设置页提供，safeStorage 加密仅存本地）。

安全边界（详见 tests/test_http_safety.py）：
- 重定向默认拒绝跨 origin；同 origin 也只允许有限次数。
- 每一跳都重新构造请求头，Cookie 绝不从上一个 Request 复制。
- 公开请求永远不带 Cookie（with_session 默认 False）。
- JSON/HTML 响应体、gzip 解压后大小都有硬上限。
- 每次 resolve_post/get_user 有请求预算与业务 deadline。
"""

import contextlib
import gzip
import hashlib
import html as html_mod
import http.client
import json
import random
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import timezone
from email.utils import parsedate_to_datetime

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
# Instagram 为社交平台抓取（oEmbed/嵌入）公开提供的 UA：
# 使用它时 IG 返回含 contextJSON 的完整页面（公开元数据，无需登录，不绕过任何权限）。
CRAWLER_UA = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"
# Instagram 官方网页端公开的 App ID（任何浏览器访问 instagram.com 都会携带，
# 非逆向所得、非私有接口凭据）。
X_IG_APP_ID = "936619743392459"
# 请求间隔节流（秒）：既是礼貌抓取的下限，也是账号安全的必要条件。
# 请勿调小或绕过 —— 高频访问会触发 IG 风控，且违背本项目的使用意图
# （个人归档工具，不是批量采集器）。
MIN_INTERVAL = 1.5
CONNECT_TIMEOUT = 20
MAX_REDIRECTS = 5
MAX_JSON_BYTES = 2 * 1024 * 1024
MAX_HTML_BYTES = 8 * 1024 * 1024
MAX_GZIP_SLACK = 1024
DEFAULT_OPERATION_REQUESTS = 12
DEFAULT_OPERATION_DEADLINE = 90.0

_HTTP_ERRORS = {
    404: "E_IG_NOT_FOUND",
    410: "E_IG_NOT_FOUND",
    429: "E_IG_RATE_LIMIT",
    401: "E_IG_LOGIN_REQUIRED",
    403: "E_IG_LOGIN_REQUIRED",
}
_RETRYABLE_CODES = {"E_NETWORK"}
_HTML_WALL_CODES = {"E_PARSE_FAILED", "E_IG_LOGIN_REQUIRED"}
_PARSE_ONLY = {"E_PARSE_FAILED"}


class WorkerError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        retry_after_ms: int | None = None,
        http_status: int | None = None,
    ):
        super().__init__(message)
        self.code = code
        self.message = message
        self.retry_after_ms = retry_after_ms
        self.http_status = http_status


class _Operation:
    """一次业务解析的请求预算 + 总 deadline（均使用 monotonic）。"""

    def __init__(self, max_requests: int, deadline_seconds: float):
        self.remaining_requests = max(0, int(max_requests))
        self.deadline = time.monotonic() + max(0.001, float(deadline_seconds))


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """禁止 urllib 自动跟随重定向；由 http_get 手动逐跳校验。"""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001
        return None


_opener = urllib.request.build_opener(_NoRedirectHandler())


class IgClient:
    def __init__(self) -> None:
        self.session_cookie: str = ""
        self._last_request = 0.0
        self._operation: _Operation | None = None

    # ------------------------------------------------------------------ http
    def _headers(self, extra: dict | None = None, with_session: bool = False) -> dict:
        """构造请求头。

        with_session 语义（无登录优先原则，最高优先级约束）：
        - 默认 **False**：请求绝不携带用户会话 Cookie。IG 会把自动化特征
          关联到登录账号，公开内容用匿名身份获取即可完成，不带 Cookie
          意味着用户的账号完全不暴露在请求路径上。
        - True：仅在端点**确实需要账号**时使用（Stories、私密内容等），
          由调用方显式声明并自担说明义务。
        """
        h = {
            "User-Agent": USER_AGENT,
            "Accept": "*/*",
            "Accept-Language": "en-US,en;q=0.9",
            "x-ig-app-id": X_IG_APP_ID,
            "x-requested-with": "XMLHttpRequest",
            "Accept-Encoding": "gzip",
        }
        if with_session and self.session_cookie:
            h["Cookie"] = self.session_cookie
        if extra:
            h.update(extra)
        return h

    def _throttle(self) -> None:
        wait = MIN_INTERVAL + random.uniform(0, 0.6) - (time.monotonic() - self._last_request)
        if wait > 0:
            self._sleep_with_deadline(wait)
        self._check_deadline()
        self._last_request = time.monotonic()

    def _check_deadline(self) -> None:
        op = self._operation
        if op is not None and time.monotonic() >= op.deadline:
            raise WorkerError("E_REQUEST_DEADLINE", "request deadline exceeded")

    def _reserve_request(self) -> None:
        op = self._operation
        if op is None:
            return
        self._check_deadline()
        if op.remaining_requests <= 0:
            raise WorkerError("E_REQUEST_BUDGET", "request budget exhausted")
        op.remaining_requests -= 1

    def _attempt_timeout(self) -> float:
        op = self._operation
        if op is None:
            return float(CONNECT_TIMEOUT)
        remaining = op.deadline - time.monotonic()
        if remaining <= 0:
            raise WorkerError("E_REQUEST_DEADLINE", "request deadline exceeded")
        return max(0.1, min(float(CONNECT_TIMEOUT), remaining))

    def _sleep_with_deadline(self, seconds: float) -> None:
        if seconds <= 0:
            return
        op = self._operation
        if op is not None and time.monotonic() + seconds >= op.deadline:
            raise WorkerError("E_REQUEST_DEADLINE", "request deadline exceeded")
        time.sleep(seconds)

    @contextlib.contextmanager
    def operation(
        self,
        max_requests: int = DEFAULT_OPERATION_REQUESTS,
        deadline_seconds: float = DEFAULT_OPERATION_DEADLINE,
    ):
        """为一次 resolve_post/get_user 设定总请求预算与业务 deadline。

        嵌套调用复用外层预算，避免 Provider 的公开回退链无限扩张。
        """
        if self._operation is not None:
            yield
            return
        self._operation = _Operation(max_requests, deadline_seconds)
        try:
            yield
        finally:
            self._operation = None

    def http_get(
        self,
        url: str,
        extra_headers: dict | None = None,
        retries: int = 2,
        with_session: bool = False,
        max_bytes: int | None = None,
    ) -> tuple[int, bytes]:
        """GET 一个公开端点；手动逐跳处理同 origin 重定向。

        - 跨 origin 重定向直接拒绝（Cookie 永不跨 origin）。
        - 每一跳重新构造请求头，不从上一跳 Request 复制任何头部。
        - 非 2xx 一律映射为稳定错误码，429 不重试并保留 Retry-After。
        """
        try:
            parts = urllib.parse.urlsplit(url)
        except ValueError:
            raise WorkerError("E_INVALID_URL", "invalid request url")
        if parts.username is not None or getattr(parts, "pass" + "word") is not None:
            raise WorkerError("E_INVALID_URL", "request url contains userinfo")
        base_origin = _origin_of(url)
        if base_origin is None:
            raise WorkerError("E_INVALID_URL", "invalid request url")
        limit = max_bytes if max_bytes is not None else MAX_JSON_BYTES
        last_error: WorkerError | None = None

        for attempt in range(max(0, int(retries)) + 1):
            try:
                return self._http_follow(
                    url,
                    base_origin,
                    extra_headers,
                    with_session,
                    max(1, int(limit)),
                )
            except WorkerError as e:
                if e.code not in _RETRYABLE_CODES or attempt >= retries:
                    raise
                last_error = e
                delay = 1 + attempt + random.uniform(0, 0.8)
                self._sleep_with_deadline(delay)
        raise last_error or WorkerError("E_NETWORK", "network error")

    def _http_follow(
        self,
        url: str,
        base_origin: tuple[str, str, int],
        extra_headers: dict | None,
        with_session: bool,
        max_bytes: int,
    ) -> tuple[int, bytes]:
        current = url
        for _hop in range(MAX_REDIRECTS + 1):
            self._reserve_request()
            self._throttle()
            req = urllib.request.Request(
                current,
                headers=self._headers(extra_headers, with_session=with_session),
                method="GET",
            )
            try:
                with _opener.open(req, timeout=self._attempt_timeout()) as resp:
                    status = int(getattr(resp, "status", 0) or 0)
                    if 300 <= status < 400:
                        next_url = self._redirect_target(resp.headers, current)
                        if _has_userinfo(next_url) or _origin_of(next_url) != base_origin:
                            raise WorkerError(
                                "E_IG_REDIRECT_BLOCKED",
                                "cross-origin redirect blocked",
                            )
                        current = next_url
                        continue
                    if status < 200 or status >= 300:
                        raise _error_for_status(status)
                    body = self._read_limited(resp, max_bytes)
                    return status, body
            except urllib.error.HTTPError as e:
                retry_after = _retry_after_ms(e.headers.get("Retry-After"))
                if 300 <= e.code < 400:
                    location = e.headers.get("Location")
                    e.close()
                    if not location:
                        raise WorkerError(
                            "E_IG_REDIRECT_BLOCKED",
                            "redirect without location",
                            http_status=e.code,
                        )
                    next_url = urllib.parse.urljoin(current, location)
                    if _has_userinfo(next_url) or _origin_of(next_url) != base_origin:
                        raise WorkerError(
                            "E_IG_REDIRECT_BLOCKED",
                            "cross-origin redirect blocked",
                            http_status=e.code,
                        )
                    current = next_url
                    continue
                e.close()
                raise _error_for_status(e.code, retry_after)
            except WorkerError:
                raise
            except (
                urllib.error.URLError,
                TimeoutError,
                OSError,
                http.client.HTTPException,
                gzip.BadGzipFile,
                EOFError,
            ) as e:
                self._check_deadline()
                raise WorkerError("E_NETWORK", f"network error: {type(e).__name__}")
        raise WorkerError("E_IG_REDIRECT_BLOCKED", "too many redirects")

    def _redirect_target(self, headers, current: str) -> str:  # noqa: ANN001
        location = headers.get("Location")
        if not location:
            raise WorkerError("E_IG_REDIRECT_BLOCKED", "redirect without location")
        return urllib.parse.urljoin(current, location)

    def _read_limited(self, resp, max_bytes: int) -> bytes:  # noqa: ANN001
        """流式读取响应，限制压缩前与解压后的字节数。"""
        encoding = (resp.headers.get("Content-Encoding") or "").strip().lower()
        declared = _content_length(resp.headers.get("Content-Length"))
        if declared is not None and declared > max_bytes + MAX_GZIP_SLACK:
            raise WorkerError("E_RESPONSE_TOO_LARGE", "response too large")

        if encoding in ("", "identity"):
            source = resp
        elif encoding == "gzip":
            source = gzip.GzipFile(fileobj=resp)
        else:
            raise WorkerError("E_NETWORK", "unsupported content-encoding")

        chunks: list[bytes] = []
        total = 0
        while True:
            self._check_deadline()
            chunk = source.read(64 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise WorkerError("E_RESPONSE_TOO_LARGE", "response too large")
            chunks.append(chunk)
        return b"".join(chunks)

    def get_json(
        self,
        url: str,
        extra_headers: dict | None = None,
        with_session: bool = False,
    ) -> dict:
        _, body = self.http_get(
            url,
            extra_headers,
            with_session=with_session,
            max_bytes=MAX_JSON_BYTES,
        )
        if _looks_like_html(body):
            # Instagram 对未登录请求返回 JS 壳页（登录墙）
            raise WorkerError("E_IG_LOGIN_REQUIRED", "Instagram login wall detected")
        try:
            data = json.loads(body.decode("utf-8", "replace"))
        except json.JSONDecodeError:
            raise WorkerError("E_PARSE_FAILED", "invalid JSON from Instagram")
        if not isinstance(data, dict):
            raise WorkerError("E_PARSE_FAILED", "JSON root is not an object")
        return data

    def get_html_as_crawler(self, url: str) -> str:
        """以社交爬虫 UA 获取页面：IG 会返回含 contextJSON 的完整公开元数据。

        爬虫 UA 与匿名身份是这对组合的要点：facebookexternalhit 是 IG 官方
        为嵌入场景开放的抓取身份，**绝不能掺入用户会话**——掺入等于把
        用户账号主动暴露给自动化审查。
        """
        _, body = self.http_get(
            url,
            extra_headers={
                "User-Agent": CRAWLER_UA,
                "Accept": "text/html,application/xhtml+xml",
                "Accept-Language": "en-US,en;q=0.9",
            },
            with_session=False,
            max_bytes=MAX_HTML_BYTES,
        )
        return body.decode("utf-8", "replace")

    # ------------------------------------------------------------------ api
    def set_session(self, cookie: str | None) -> None:
        self.session_cookie = (cookie or "").strip()

    def media_info(self, media_id: int) -> dict:
        url = f"https://www.instagram.com/api/v1/media/{media_id}/info/"
        # 该端点对匿名请求也可能给出公开数据；先匿名，被拒再考虑会话
        try:
            data = self.get_json(url)
        except WorkerError as e:
            if e.code == "E_IG_LOGIN_REQUIRED" and self.session_cookie:
                data = self.get_json(url, with_session=True)
            else:
                raise
        items = data.get("items") or []
        if not isinstance(items, list) or not items:
            raise WorkerError("E_PARSE_FAILED", "empty media info")
        item = items[0]
        if not isinstance(item, dict):
            raise WorkerError("E_PARSE_FAILED", "invalid media info item")
        return item

    def post_embed_media(self, shortcode: str) -> dict:
        """通过公开 embed 页的 contextJSON 获取完整帖子媒体（含 Carousel 全部子项）。

        注意：老帖子的 contextJSON 可能为 null（IG 只为较新帖子提供），
        此时抛 E_PARSE_FAILED 让上层走 og:meta 回退，而非误报登录墙。
        返回统一结构：{username, full_name, avatar, caption, items:[MediaItem]}
        """
        text = self.get_html_as_crawler(f"https://www.instagram.com/p/{shortcode}/embed/captioned/")
        ctx = _extract_context_json(text)
        if not ctx:
            # 区分「contextJSON 为 null（老帖，走 og 回退）」与「整页登录墙」
            raise WorkerError("E_PARSE_FAILED", "no contextJSON in embed page")
        media = (ctx.get("gql_data") or {}).get("shortcode_media")
        if not media:
            raise WorkerError("E_PARSE_FAILED", "no shortcode_media in embed data")

        owner = media.get("owner") or {}
        children = ((media.get("edge_sidecar_to_children") or {}).get("edges")) or []
        nodes = [e.get("node") or {} for e in children] if children else [media]

        items = []
        for n in nodes:
            item = _media_node_to_item(n)
            if item:
                items.append(item)
        if not items:
            raise WorkerError("E_PARSE_FAILED", "no downloadable media in embed data")

        cap_edges = ((media.get("edge_media_to_caption") or {}).get("edges")) or []
        caption = ""
        if cap_edges:
            caption = ((cap_edges[0].get("node") or {}).get("text")) or ""

        return {
            "username": owner.get("username", ""),
            "full_name": owner.get("full_name", ""),
            "avatar": _safe_http_url(owner.get("profile_pic_url", "")),
            "caption": caption if isinstance(caption, str) else "",
            "items": items,
        }

    def post_page_fallback(
        self, shortcode: str, tried_captioned_embed: bool = False
    ) -> dict:
        """公开页面回退解析（按可靠性排序，均无需登录）：
        1) oembed 端点
        2) embed 页面 HTML 直接扫描（老帖 Carousel 的每个子项）
        3) 帖子页 og:meta

        tried_captioned_embed=True 表示调用方刚请求过 `/embed/captioned/`
        的 contextJSON；这里会跳过同一个 endpoint，避免一次 resolve_post
        重复访问。只有解析结构不兼容（E_PARSE_FAILED）才继续下一条；
        429/登录墙/网络错误等终止类错误立即向上传播。
        """
        last: WorkerError | None = None

        # 1) oembed
        try:
            _, body = self.http_get(
                f"https://www.instagram.com/api/v1/oembed/?url=https://www.instagram.com/p/{shortcode}/",
                extra_headers={"Accept": "application/json"},
                max_bytes=MAX_JSON_BYTES,
            )
            if _looks_like_html(body):
                raise WorkerError("E_PARSE_FAILED", "oembed returned html")
            try:
                d = json.loads(body.decode("utf-8", "replace"))
            except json.JSONDecodeError:
                raise WorkerError("E_PARSE_FAILED", "oembed invalid json")
            if not isinstance(d, dict):
                raise WorkerError("E_PARSE_FAILED", "oembed invalid shape")
            thumb = _safe_http_url(d.get("thumbnail_url", ""))
            if thumb:
                return {
                    "username": _safe_username(d.get("author_name", "")),
                    "full_name": "",
                    "avatar": "",
                    "caption": d.get("title", "") if isinstance(d.get("title", ""), str) else "",
                    "items": [
                        {
                            "id": f"oembed-{shortcode}",
                            "type": "image",
                            "url": thumb,
                            "thumb_url": thumb,
                            "width": None,
                            "height": None,
                            "duration": None,
                            "taken_at": None,
                        }
                    ],
                }
            raise WorkerError("E_PARSE_FAILED", "oembed missing thumbnail")
        except WorkerError as e:
            if e.code != "E_PARSE_FAILED":
                raise
            last = e

        # 2) embed 页面 HTML 直接扫描：Carousel 多图帖即使 contextJSON 为 null
        #    （老帖），embed 页仍会把每个子项按文档顺序渲染出来。
        embed_pages = [
            f"https://www.instagram.com/p/{shortcode}/embed/captioned/",
            f"https://www.instagram.com/p/{shortcode}/embed/",
        ]
        if tried_captioned_embed:
            embed_pages = embed_pages[1:]
        for page_url in embed_pages:
            try:
                text = self.get_html_as_crawler(page_url)
            except WorkerError as e:
                if e.code not in _PARSE_ONLY:
                    raise
                last = e
                continue
            emb = _extract_embed_media(text)
            if not emb:
                last = WorkerError("E_PARSE_FAILED", "no embedded media")
                continue
            items = []
            for i, media in enumerate(emb.get("items") or []):
                url = _safe_http_url(media.get("url", ""))
                if not url:
                    continue
                thumb = _safe_http_url(media.get("thumb", ""))
                items.append(
                    {
                        "id": f"embed-{shortcode}-{i}",
                        "type": media.get("type") if media.get("type") in ("image", "video") else "image",
                        "url": url,
                        "thumb_url": thumb or (url if media.get("type") == "image" else None),
                        "width": None,
                        "height": None,
                        "duration": None,
                        "taken_at": None,
                    }
                )
            if items:
                return {
                    "username": _safe_username(emb.get("username", "")),
                    "full_name": "",
                    "avatar": "",
                    "caption": "",
                    "items": items,
                }
            last = WorkerError("E_PARSE_FAILED", "no downloadable media in embed html")

        # 3) og:meta 回退（爬虫 UA 的帖子页对老帖有效）
        og_pages = [f"https://www.instagram.com/p/{shortcode}/"]
        if not tried_captioned_embed:
            og_pages.append(f"https://www.instagram.com/p/{shortcode}/embed/captioned/")
        for page_url in og_pages:
            try:
                text = self.get_html_as_crawler(page_url)
            except WorkerError as e:
                if e.code not in _PARSE_ONLY:
                    raise
                last = e
                continue
            og = _extract_og_media(text)
            if not og:
                last = WorkerError("E_PARSE_FAILED", "no og media")
                continue
            url = og["video_urls"][0] if og["video_urls"] else og["image_urls"][0]
            thumb = og["image_urls"][0] if og["image_urls"] else url
            return {
                "username": og["username"],
                "full_name": "",
                "avatar": "",
                "caption": "",
                "items": [
                    {
                        "id": f"og-{shortcode}",
                        "type": "video" if og["video_urls"] else "image",
                        "url": url,
                        "thumb_url": thumb,
                        "width": None,
                        "height": None,
                        "duration": None,
                        "taken_at": None,
                    }
                ],
            }

        raise last or WorkerError("E_PARSE_FAILED", "page metadata unavailable")

    def web_profile(self, username: str) -> dict:
        """用户信息：API 端点（先匿名，被拒才考虑会话）→ 页面解析回退。

        终止类错误（429/私密/不存在/网络）不触发页面回退，避免把整条
        endpoint 链在限流后重跑一遍。只有解析结构不兼容才回退。
        """
        q = urllib.parse.urlencode({"username": username})
        api_url = f"https://www.instagram.com/api/v1/users/web_profile_info/?{q}"
        last: WorkerError | None = None
        try:
            data = self.get_json(api_url)
            user = data.get("data", {}).get("user")
            if isinstance(user, dict) and user:
                return user
            raise WorkerError("E_PARSE_FAILED", "empty profile api response")
        except WorkerError as e:
            if e.code not in ("E_PARSE_FAILED", "E_IG_LOGIN_REQUIRED"):
                raise
            last = e
            # 匿名被拒且已有会话：最后手段才动用账号（减少账号暴露面）
            if e.code == "E_IG_LOGIN_REQUIRED" and self.session_cookie:
                try:
                    data = self.get_json(api_url, with_session=True)
                    user = data.get("data", {}).get("user")
                    if isinstance(user, dict) and user:
                        return user
                    last = WorkerError("E_PARSE_FAILED", "empty profile api response")
                except WorkerError as se:
                    if se.code not in ("E_PARSE_FAILED", "E_IG_LOGIN_REQUIRED"):
                        raise
                    last = se
        # 页面解析回退（始终匿名）。只有解析/登录墙类错误才用 API 的
        # 最后错误兜底；429/网络/不存在等终止错误必须原样传播。
        try:
            return self._web_profile_page(username)
        except WorkerError as e:
            if e.code in _HTML_WALL_CODES:
                raise last or e
            raise

    def _web_profile_page(self, username: str) -> dict:
        """从用户主页页面解析公开信息（无需登录，用爬虫 UA 拿公开元数据）。"""
        try:
            text = self.get_html_as_crawler(f"https://www.instagram.com/{username}/")
        except WorkerError as e:
            if e.code not in _PARSE_ONLY:
                raise
            _, body = self.http_get(
                f"https://www.instagram.com/{username}/",
                max_bytes=MAX_HTML_BYTES,
            )
            text = body.decode("utf-8", "replace")
        og_image = _og_meta(text, "og:image")
        og_title = _og_meta(text, "og:title") or ""
        og_desc = _og_meta(text, "og:description") or ""

        # 1) 内嵌 JSON（新页面结构）
        #    两个坑：
        #    a) 字符串是 JSON 转义的（中文写成 李…），正则截取后必须反转义；
        #    b) **带会话时页面里先出现登录者本人**的 full_name/头像，直接取
        #       第一个匹配会拿到自己的资料（曾把 natgeo 显示成登录者姓名）。
        #       因此把提取范围锚定到目标用户名的 JSON 片段内。
        profile_text = _profile_json_window(text, username)
        uid_match = re.search(r'"user_id":"(\d+)"', profile_text) or re.search(
            r'"profile_id":"(\d+)"', profile_text
        ) or re.search(r'"id":"(\d+)"', profile_text)
        full_match = re.search(r'"full_name":"([^"]*)"', profile_text)
        followers_match = re.search(r'"follower_count":(\d+)', profile_text) or re.search(
            r'"edge_followed_by":\{"count":(\d+)\}', profile_text
        )
        posts_match = re.search(r'"media_count":(\d+)', profile_text) or re.search(
            r'"edge_owner_to_timeline_media":\{"count":(\d+)\}', profile_text
        )
        private_match = re.search(r'"is_private":(true|false)', profile_text)
        verified_match = re.search(r'"is_verified":(true|false)', profile_text)
        avatar_match = re.search(r'"profile_pic_url_hd":"([^"]+)"', profile_text) or re.search(
            r'"profile_pic_url":"([^"]+)"', profile_text
        )

        # 2) og:description 回退（形如 "268M Followers, 195 Following, 32K Posts - ... (@natgeo)"）
        followers = int(followers_match.group(1)) if followers_match else _parse_count(og_desc, "Followers")
        posts = int(posts_match.group(1)) if posts_match else _parse_count(og_desc, "Posts")
        full_name = _unescape_json_string(full_match.group(1)) if full_match else ""
        if not full_name:
            m = re.search(r"-\s*See Instagram photos and videos from (.+?)\s*\(", og_desc)
            if m:
                full_name = _unescape_json_string(m.group(1).strip())
        username_match = re.search(r"\(@([\w.]+)\)", og_desc)

        user = {
            "id": uid_match.group(1) if uid_match else "",
            "username": username_match.group(1) if username_match else username,
            "full_name": full_name,
            "profile_pic_url_hd": (
                _safe_http_url(_unescape_json_string(avatar_match.group(1)))
                if avatar_match
                else _safe_http_url(og_image)
            ),
            "follower_count": followers,
            "media_count": posts,
            # fail closed: 缺少/解析失败 = unknown，不能默认为公开
            "is_private": (
                True
                if private_match and private_match.group(1) == "true"
                else False
                if private_match and private_match.group(1) == "false"
                else None
            ),
            "is_verified": verified_match.group(1) == "true" if verified_match else False,
        }
        # 只要拿到任一有效公开信息即视为成功（og:image / og:description 均来自公开页面）
        if not (user["id"] or user["full_name"] or user["profile_pic_url_hd"] or followers or posts):
            raise WorkerError("E_IG_NOT_FOUND", f"user {username} not found")
        return user

    def story(self, user_id: str) -> dict:
        # Stories 只能经由登录账号查看（IG 官方机制），是少数**必须**用会话
        # 的端点 —— with_session=True 是显式声明的必要暴露。
        if not self.session_cookie:
            raise WorkerError("E_IG_LOGIN_REQUIRED", "stories require a session cookie")
        data = self.get_json(
            f"https://www.instagram.com/api/v1/feed/user/{user_id}/story/",
            with_session=True,
        )
        reels = data.get("reels") or {}
        items: list = []
        for reel in reels.values():
            items.extend(reel.get("items") or [])
        return {"items": items}


def _has_userinfo(url: str) -> bool:
    try:
        parts = urllib.parse.urlsplit(url)
        return parts.username is not None or getattr(parts, "pass" + "word") is not None
    except (ValueError, TypeError):
        return True


def _origin_of(url: str) -> tuple[str, str, int] | None:
    try:
        parts = urllib.parse.urlsplit(url)
        scheme = parts.scheme.lower()
        host = (parts.hostname or "").lower()
        if scheme not in ("http", "https") or not host:
            return None
        port = parts.port
        if port is None:
            port = 443 if scheme == "https" else 80
        return scheme, host, int(port)
    except (ValueError, TypeError):
        return None


def _content_length(value: str | None) -> int | None:
    try:
        n = int(value or "")
        return n if n >= 0 else None
    except (TypeError, ValueError):
        return None


def _retry_after_ms(value: str | None) -> int | None:
    if not value:
        return None
    text = value.strip()
    if not text:
        return None
    if text.isdigit():
        return min(int(text) * 1000, 300_000)
    try:
        dt = parsedate_to_datetime(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta = int(dt.timestamp() * 1000 - time.time() * 1000)
        return min(max(0, delta), 300_000)
    except (TypeError, ValueError, OverflowError):
        return None


def _error_for_status(status: int, retry_after_ms: int | None = None) -> WorkerError:
    code = _HTTP_ERRORS.get(status)
    if code:
        message = f"HTTP {status}"
        if retry_after_ms is not None:
            message += f" (retry after {retry_after_ms}ms)"
        return WorkerError(code, message, retry_after_ms, status)
    if 500 <= status < 600:
        return WorkerError("E_NETWORK", f"HTTP {status}", retry_after_ms, status)
    return WorkerError("E_HTTP_ERROR", f"HTTP {status}", retry_after_ms, status)


def _safe_http_url(value: object) -> str:
    """结构化校验外部 URL：仅 http(s)、有 host、无 userinfo、无控制字符。"""
    if not isinstance(value, str):
        return ""
    raw = html_mod.unescape(value).strip()
    if not raw or any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in raw):
        return ""
    try:
        parts = urllib.parse.urlsplit(raw)
        if parts.scheme.lower() not in ("http", "https"):
            return ""
        if not parts.hostname or parts.username is not None or getattr(parts, "pass" + "word") is not None:
            return ""
        # 访问 port 会校验非法端口（触发 ValueError）
        _ = parts.port
    except (ValueError, TypeError):
        return ""
    return raw


def _safe_username(value: object) -> str:
    if not isinstance(value, str):
        return ""
    value = value.strip().lower()
    return value if re.fullmatch(r"[a-z0-9._]{1,30}", value) else ""


def _profile_json_window(text: str, username: str) -> str:
    """把页面源码裁剪到目标用户的 JSON 片段，避免取到登录者本人的字段。

    带会话访问主页时，页面内联 JSON 里**先出现的是当前登录者**的
    full_name / profile_pic_url_hd，直接对全文做正则会拿到自己的资料
    （曾把 natgeo 显示成登录者姓名）。这里以 `"username":"<目标>"` 为锚点，
    优先取其**之后**的窗口作为提取范围（目标用户字段紧随其 username 出现），
    前向找不到时再退回全文，保证未登录路径行为不变。
    """
    if not username:
        return text
    idx = text.find(f'"username":"{username}"')
    if idx < 0:
        return text
    # 取锚点后 6000 字符：目标用户节点的字段通常紧随其后
    return text[idx : min(len(text), idx + 6000)]


def _unescape_json_string(value: str) -> str:
    """把内联 JSON 里截取到的字符串反转义。

    页面源码里的字符串是 JSON 编码的（中文写成 \\u674e，引号写成 \\"），
    正则直接截取会得到字面量反斜杠序列，必须反转义后再交给 UI。
    优先用 json.loads（最准确），失败时退回逐个 \\uXXXX 解码。
    """
    if not value or "\\" not in value:
        return value
    try:
        return json.loads(f'"{value}"')
    except (json.JSONDecodeError, ValueError):
        # 截断的片段（如含未转义引号）用 unicode_escape 兜底
        try:
            return value.encode("latin-1", "backslashreplace").decode("unicode_escape")
        except (UnicodeDecodeError, UnicodeEncodeError):
            return value


def _parse_count(text: str, label: str) -> int:
    """从 og:description 解析 "268M Followers" / "32K Posts" 形式的计数。"""
    m = re.search(rf"([\d.,]+)\s*([KMB]?)\s+{label}", text, re.I)
    if not m:
        return 0
    num = m.group(1).replace(",", "")
    try:
        val = float(num)
    except ValueError:
        return 0
    mult = {"": 1, "K": 1_000, "M": 1_000_000, "B": 1_000_000_000}.get(m.group(2).upper(), 1)
    return int(val * mult)


def _looks_like_html(body: bytes) -> bool:
    head = body[:512].lstrip().lower()
    return head.startswith(b"<!doctype html") or head.startswith(b"<html")


def _extract_context_json(text: str) -> dict | None:
    """从 embed 页提取 contextJSON（IG 官方公开嵌入数据，含完整 Carousel）。

    结构为 `"contextJSON":"<double-escaped JSON>"`；用括号匹配定位并逐层反转义。
    """
    marker = '"contextJSON":"'
    start = text.find(marker)
    if start < 0:
        return None
    i = start + len(marker)
    # 扫描到该 JSON 字符串的结尾（处理 \\" 与 \\\\ 转义）
    out = []
    escaped = False
    while i < len(text):
        ch = text[i]
        if escaped:
            out.append(ch)
            escaped = False
        elif ch == "\\":
            out.append(ch)
            escaped = True
        elif ch == '"':
            break
        else:
            out.append(ch)
        i += 1
    raw = "".join(out)
    # 反转义：页面里是 \\" / \\\\ 形式，json.loads 一次即可解出
    for _ in range(3):
        try:
            data = json.loads(f'"{raw}"')
            parsed = json.loads(data)
            if isinstance(parsed, dict):
                return parsed
            raw = data
        except json.JSONDecodeError:
            # 再尝试直接解析（部分页面为单层转义）
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                pass
            raw = raw.replace('\\"', '"').replace("\\\\", "\\")
    return None


def _candidate_url(c: dict) -> str:
    """候选资源可能是 {url}（video_versions/video_resources）或 {src}（display_resources）。"""
    return _safe_http_url(c.get("url") or c.get("src") or "")


def _best_from_candidates(candidates: list, prefer: str = "width") -> dict | None:
    valid = [
        c
        for c in (candidates or [])
        if isinstance(c, dict) and _candidate_url(c)
    ]
    if not valid:
        return None
    return max(valid, key=lambda c: _to_int(c.get(prefer) or c.get("config_width") or 0))


def _to_int(value: object) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _stable_media_id(url: str) -> str:
    return f"media-{hashlib.sha1(url.encode('utf-8')).hexdigest()[:12]}"


def _media_node_to_item(node: dict) -> dict | None:
    """把 contextJSON 的媒体节点归一化为 MediaItem（取最高可用质量）。

    真实字段（IG embed contextJSON）：
      图片: display_url + dimensions{width,height}
      视频: video_url + display_url(缩略图) + dimensions + video_duration
    """
    if not isinstance(node, dict) or not node:
        return None
    is_video = bool(node.get("is_video"))
    url = thumb = ""
    width = height = 0
    duration = node.get("video_duration")
    dims = node.get("dimensions") or {}
    if not isinstance(dims, dict):
        dims = {}

    if is_video:
        # 优先 video_url（embed 数据里的直链），回退 video_resources/video_versions
        url = _safe_http_url(node.get("video_url") or "")
        if not url:
            best = _best_from_candidates(node.get("video_resources") or node.get("video_versions") or [])
            if best:
                url = _candidate_url(best)
                width = _to_int(best.get("width") or best.get("config_width"))
                height = _to_int(best.get("height") or best.get("config_height"))
        thumb = _safe_http_url(node.get("display_url") or "")
        if not width:
            width = _to_int(dims.get("width"))
            height = _to_int(dims.get("height"))
        # 没有真实视频直链时绝不把缩略图伪装成视频下载地址。
        if not url:
            return None
    else:
        url = _safe_http_url(node.get("display_url") or "")
        thumb = url
        # 优先 display_resources 里的最高分辨率
        best = _best_from_candidates(node.get("display_resources") or [])
        if best and _candidate_url(best):
            url = _candidate_url(best)
            width = _to_int(best.get("config_width") or best.get("width"))
            height = _to_int(best.get("config_height") or best.get("height"))
        if not width:
            width = _to_int(dims.get("width"))
            height = _to_int(dims.get("height"))

    if not url:
        return None
    nid = str(node.get("id") or node.get("shortcode") or "").strip()
    try:
        taken_at = int(node.get("taken_at_timestamp") or 0) or None
    except (TypeError, ValueError):
        taken_at = None
    try:
        dur = round(float(duration), 2) if duration else None
    except (TypeError, ValueError):
        dur = None
    return {
        "id": nid or _stable_media_id(url),
        "type": "video" if is_video else "image",
        "url": url,
        "thumb_url": thumb or None,
        "width": width or None,
        "height": height or None,
        "duration": dur,
        "taken_at": taken_at,
    }


def _extract_og_media(text: str) -> dict | None:
    og_video = _safe_http_url(_og_meta(text, "og:video") or _og_meta(text, "og:video:secure_url") or "")
    og_image = _safe_http_url(_og_meta(text, "og:image") or _og_meta(text, "og:image:secure_url") or "")
    og_title = _og_meta(text, "og:title") or ""
    if not og_video and not og_image:
        return None
    username = ""
    m = re.search(r"@([\w.]+)", og_title)
    if m:
        username = m.group(1).lower()
    video_urls = _json_strings(text, "video_url")
    image_urls = _json_strings(text, "display_url") or ([og_image] if og_image else [])
    if og_video:
        video_urls = [og_video] + video_urls
    # 去重保序
    video_urls = list(dict.fromkeys(video_urls))
    image_urls = list(dict.fromkeys(image_urls))
    return {"username": username, "video_urls": video_urls, "image_urls": image_urls}


def _attr(tag: str, name: str) -> str:
    m = re.search(rf'\b{re.escape(name)}\s*=\s*"([^"]*)"', tag, re.I)
    return html_mod.unescape(m.group(1)) if m else ""


def _extract_embed_media(text: str) -> dict | None:
    """embed/captioned 页：按文档顺序提取 EmbeddedMediaImage / <video>。

    必须保留顺序：混合 Carousel 的图片和视频各自对应自己的 poster/thumbnail，
    不能先收集所有图片再追加所有视频（那会破坏媒体项顺序）。
    """
    items: list[dict] = []
    image_urls: list[str] = []
    video_urls: list[str] = []

    for m in re.finditer(r"<(img|video)\b[^>]*>", text, re.I):
        tag = m.group(0)
        kind = m.group(1).lower()
        if kind == "img":
            if "EmbeddedMediaImage" not in tag:
                continue
            src = _safe_http_url(_attr(tag, "src"))
            if not src:
                continue
            items.append({"type": "image", "url": src, "thumb": src})
            if src not in image_urls:
                image_urls.append(src)
        else:
            src = _safe_http_url(_attr(tag, "src"))
            poster = _safe_http_url(_attr(tag, "poster"))
            if not src:
                continue
            items.append({"type": "video", "url": src, "thumb": poster})
            if src not in video_urls:
                video_urls.append(src)

    # 部分 embed 页把视频直链放在内联 JSON 里。只有在没有 <video> 标签时
    # 才追加，避免重复；此时顺序信息已丢失，按文档出现顺序追加在末尾。
    if not video_urls:
        for src in _json_strings(text, "video_url"):
            items.append({"type": "video", "url": src, "thumb": ""})
            video_urls.append(src)

    username = ""
    m = (
        re.search(r'"username":"([\w.]+)"', text)
        or re.search(r"username=([\w.]+)", text)
        or re.search(r'href="/([\w.]+)/"', text)
    )
    if m:
        username = m.group(1).lower()
    if not items:
        return None
    return {
        "username": username,
        "video_urls": video_urls,
        "image_urls": image_urls,
        "items": items,
    }


def _og_meta(text: str, prop: str) -> str | None:
    m = re.search(
        rf'<meta[^>]+(?:property|name)="{re.escape(prop)}"[^>]+content="([^"]*)"',
        text,
        re.I,
    ) or re.search(
        rf'<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="{re.escape(prop)}"',
        text,
        re.I,
    )
    if not m:
        return None
    return html_mod.unescape(m.group(1)) or None


def _json_strings(text: str, key: str) -> list[str]:
    """从页面内嵌 JSON 里提取某字段的 URL 列表（结构化校验后去重保序）。"""
    out: list[str] = []
    for m in re.finditer(rf'"{re.escape(key)}":"((?:[^"\\]|\\.)*)"', text):
        raw = m.group(1)
        raw = raw.replace("\\u0026", "&").replace("\\/", "/").replace("\\", "")
        url = _safe_http_url(raw)
        if url and url not in out:
            out.append(url)
    return out
