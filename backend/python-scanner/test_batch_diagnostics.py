import unittest
from types import SimpleNamespace as NS
from unittest.mock import Mock
from page_readiness import response_is_challenge
from navigation_retry import navigate_with_retries
from scan_diagnostics import transport_reason

class BatchDiagnostics(unittest.TestCase):
    def test_waf(self):
        for action in ("challenge","captcha"):
            self.assertTrue(response_is_challenge(NS(status=202,headers={"x-amzn-waf-action":action})))
        self.assertFalse(response_is_challenge(NS(status=202,headers={})))

    def test_rate_limit_returns_to_queue(self):
        navigate=Mock(return_value=NS(status=429,headers={}))
        page=Mock(url="https://example.org")
        navigate_with_retries(page,page.url,navigate)
        self.assertEqual(navigate.call_count,1)

    def test_safe_transport(self):
        self.assertEqual(transport_reason("net::ERR_FAILED"),"ERR_FAILED")
        self.assertEqual(transport_reason("secret@example.org"),"UNKNOWN_TRANSPORT")

class ProxyStartupTests(unittest.TestCase):
    def test_proxy_error_is_safe_and_terminal(self):
        from proxy_fallback import run_with_proxy_fallback
        class InvalidProxy(Exception): pass
        def attempt(proxy):
            if proxy:
                raise InvalidProxy("http://user:secret@host")
            return {"success":False,"errorCode":"ACCESS_DENIED"}
        result=run_with_proxy_fallback(attempt,"fallback")
        self.assertEqual(result["errorCode"],"PROXY_CONNECT_FAILED")
        self.assertEqual(result["directErrorCode"],"ACCESS_DENIED")
        self.assertNotIn("secret",str(result))
    def test_loading_grace(self):
        page=NS(wait_for_timeout=Mock())
        from page_readiness import wait_for_ready
        from unittest.mock import patch
        with patch("page_readiness.time.monotonic",side_effect=[0,46,56]):
            result=wait_for_ready(page,lambda p:dict(bodyChars=2000,readyState="loading"),lambda:NS(status=200,headers={}))
        page.wait_for_timeout.assert_called_once()
        self.assertFalse(result["auditableReady"])

class ProxyAuthTests(unittest.TestCase):
    def test_terminal_and_recovered(self):
        from navigation_retry import terminal_proxy_auth
        from types import SimpleNamespace as NS
        self.assertTrue(terminal_proxy_auth(True, NS(status=407)))
        self.assertFalse(terminal_proxy_auth(True, NS(status=200)))
        self.assertFalse(terminal_proxy_auth(False, NS(status=407)))
        self.assertFalse(terminal_proxy_auth(True, None))

