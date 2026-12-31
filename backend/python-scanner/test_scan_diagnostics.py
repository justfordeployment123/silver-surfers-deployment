import unittest
from scan_diagnostics import response_details, transport_reason

class Diagnostics(unittest.TestCase):
    def test_privacy_and_challenge(self):
        d=response_details("https://user:secret@example.org/private?token=secret",403,{"cf-mitigated":"challenge","set-cookie":"secret","server":"cloudflare","retry-after":"30"})
        self.assertEqual(d["host"],"example.org")
        self.assertEqual(d["challenge"],"cloudflare")
        self.assertEqual(d["retrySeconds"],30)
        self.assertNotIn("secret",str(d))
        self.assertNotIn("private",str(d))
    def test_generic_denial(self):
        self.assertIsNone(response_details("https://example.org",403,{"server":"cloudflare"})["challenge"])
        self.assertEqual(transport_reason("Page.goto: NS_ERROR_PROXY_FORBIDDEN"),"NS_ERROR_PROXY_FORBIDDEN")
