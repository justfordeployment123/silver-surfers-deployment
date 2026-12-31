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
