"""Worker 进程协议集成测试（subprocess + 行分隔 JSON-RPC）。"""

import io
import json
import os
import subprocess
import sys
import unittest
from unittest import mock

WORKER = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "main.py")


class TestWorkerProtocol(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.proc = subprocess.Popen(
            [sys.executable, WORKER],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )

    @classmethod
    def tearDownClass(cls):
        if cls.proc.stdin:
            cls.proc.stdin.close()
        cls.proc.wait(timeout=5)

    def rpc(self, rid, method, params=None):
        frame = json.dumps({"id": rid, "method": method, "params": params or {}})
        self.proc.stdin.write((frame + "\n").encode())
        self.proc.stdin.flush()
        while True:
            line = self.proc.stdout.readline()
            if not line:
                raise AssertionError("worker closed stdout")
            msg = json.loads(line.decode())
            if "event" in msg:
                continue  # 跳过日志事件帧
            if msg.get("id") == rid:
                return msg

    def test_handshake(self):
        resp = self.rpc(0, "handshake")
        self.assertTrue(resp["ok"])
        self.assertEqual(resp["result"]["protocol"], 2)
        self.assertEqual(resp["result"]["provider"], "instagram")

    def test_classify_url(self):
        resp = self.rpc(1, "classify_url", {"url": "https://www.instagram.com/p/B1LbfVPlwIA/"})
        self.assertEqual(resp["result"], {"kind": "post", "shortcode": "B1LbfVPlwIA"})

    def test_classify_username_variants(self):
        # 与 TS 侧 normalizeInput 对齐：@前缀、末尾斜杠都归一到用户名
        for rid, raw in ((10, "@natgeo"), (11, "natgeo/")):
            resp = self.rpc(rid, "classify_url", {"url": raw})
            self.assertEqual(resp["result"], {"kind": "profile", "username": "natgeo"})

    def test_unknown_method_is_error(self):
        resp = self.rpc(2, "definitely_not_a_method")
        self.assertFalse(resp["ok"])
        self.assertEqual(resp["error"]["code"], "E_INTERNAL")

    def test_resolve_post_shortcode_media_id(self):
        resp = self.rpc(3, "shortcode_to_media_id", {"shortcode": "B1LbfVPlwIA"})
        self.assertEqual(resp["result"]["media_id"], "2110901750722920960")


class TestWorkerEncoding(unittest.TestCase):
    def test_send_is_ascii_safe_on_gbk_stdout(self):
        """Windows 控制台/管道可能是 GBK；非 ASCII 帧不能抛 UnicodeEncodeError。"""
        # 仅在本测试内导入 worker 模块，避免收集阶段就执行 main.py 的
        # 路径注入与 provider 初始化，影响同一进程里的其他测试。
        sys.path.insert(0, os.path.dirname(WORKER))
        try:
            import main as worker_main
        finally:
            sys.path.pop(0)
        buf = io.BytesIO()
        wrapper = io.TextIOWrapper(buf, encoding="gbk", write_through=True)
        with mock.patch.object(worker_main.sys, "stdout", wrapper):
            worker_main._send({"text": "中文😀"})
        wrapper.flush()
        self.assertIn(b"\\u4e2d", buf.getvalue())


if __name__ == "__main__":
    unittest.main()
