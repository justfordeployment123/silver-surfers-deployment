import unittest
from unittest.mock import patch
from redirect_policy import permits_quick_redirect

class QuickRedirectTests(unittest.TestCase):
    @patch("redirect_policy.socket.getaddrinfo")
    def test_only_public_destinations_when_enabled(self, resolve):
        resolve.return_value = [(None, None, None, None, ("8.8.8.8", 443))]
        with patch.dict("os.environ", {"SCANNER_FOLLOW_PUBLIC_QUICK_REDIRECTS": "true"}):
            self.assertTrue(permits_quick_redirect("https://new.example", True))
            self.assertFalse(permits_quick_redirect("https://new.example", False))
            self.assertFalse(permits_quick_redirect("https://127.0.0.1", True))
            resolve.return_value = [(None, None, None, None, ("10.0.0.1", 443))]
            self.assertFalse(permits_quick_redirect("https://new.example", True))
