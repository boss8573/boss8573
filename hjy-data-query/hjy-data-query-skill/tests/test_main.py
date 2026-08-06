"""huijingying-data-query 引擎离线单元测试。

不发起真实网络请求：通过替换 _build_and_send / generate_hjy_sign 捕获请求参数。
运行：python -m unittest discover -s tests -v
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import main


class QueryEngineTest(unittest.TestCase):
    def setUp(self):
        self._orig_build = main._build_and_send
        self._orig_sign = main.generate_hjy_sign

    def tearDown(self):
        main._build_and_send = self._orig_build
        main.generate_hjy_sign = self._orig_sign

    def _capture(self):
        captured = {}

        def fake_build(method, biz_params, creds):
            captured["method"] = method
            captured["biz_params"] = dict(biz_params)
            return {"ok": True}

        def spy_sign(params, app_key):
            captured["hjy_sign_params"] = dict(params)
            return self._orig_sign(params, app_key)

        main._build_and_send = fake_build
        main.generate_hjy_sign = spy_sign
        return captured

    def test_unknown_api_raises(self):
        with self.assertRaises(ValueError):
            main.query("not_exist_api", {})

    def test_missing_required_param_raises(self):
        with self.assertRaises(ValueError):
            main.query("delivery_summary", {})

    def test_common_fields_injected_and_signed(self):
        captured = self._capture()
        main.query("delivery_summary", {"businessDate": "2026-04-01"})
        creds = main.load_credentials()
        self.assertEqual(captured["biz_params"]["appId"], creds["hjy_app_id"])
        self.assertEqual(captured["biz_params"]["sid"], creds["sid"])
        self.assertIn("hjySign", captured["biz_params"])
        self.assertIn("appId", captured["hjy_sign_params"])
        self.assertIn("sid", captured["hjy_sign_params"])

    def test_serialize_sign_uses_array_but_request_sends_raw(self):
        captured = self._capture()
        main.query("delivery_summary", {"businessDate": "2026-04-01", "shopNo": "S1,S2"})
        self.assertEqual(captured["biz_params"]["shopNo"], "S1,S2")
        self.assertEqual(captured["hjy_sign_params"]["shopNo"], '["S1","S2"]')

    def test_next_request_id_passthrough(self):
        captured = self._capture()
        main.query("delivery_summary", {"businessDate": "2026-04-01", "nextRequestId": "abc123"})
        self.assertEqual(captured["biz_params"]["nextRequestId"], "abc123")
        self.assertEqual(captured["hjy_sign_params"]["nextRequestId"], "abc123")

    def test_sid_override(self):
        captured = self._capture()
        main.query("delivery_summary", {"businessDate": "2026-04-01"}, sid="custom_shop")
        self.assertEqual(captured["biz_params"]["sid"], "custom_shop")


if __name__ == "__main__":
    unittest.main()
