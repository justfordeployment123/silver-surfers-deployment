import unittest
from types import SimpleNamespace as NS
from unittest.mock import Mock

class GuardTests(unittest.TestCase):
    def test_redirect_wait_once(self):
        from navigation_retry import wait_for_redirect
        page=Mock()
        wait_for_redirect(page, NS(status=307,headers={"retry-after":"4"}))
        page.wait_for_timeout.assert_called_once_with(4000)
        page.reset_mock()
        wait_for_redirect(page, NS(status=307,headers={"retry-after":"120"}))
        page.wait_for_timeout.assert_not_called()

    def test_no_scoring_challenges(self):
        from audit_recovery import rendering_retry
        for code in ("BOT_CHALLENGE","ACCESS_DENIED","RATE_LIMITED","PROXY_AUTH_FAILED","TLS_HANDSHAKE_ERROR"):
            self.assertFalse(rendering_retry({"errorCode":code},True,True))
        self.assertTrue(rendering_retry({"errorCode":"PAGE_NOT_READY"},True,True))
        self.assertFalse(rendering_retry({"errorCode":"PAGE_NOT_READY"},False,True))
        self.assertFalse(rendering_retry({"errorCode":"PAGE_NOT_READY"},True,False))

    def test_chromium_local_document(self):
        from audit_recovery import chromium_browser
        from browser_runtime import new_scanner_page
        with chromium_browser() as browser:
            page = new_scanner_page(browser, {})
            page.set_content("<main><h1>Controlled audit fixture</h1></main>")
            self.assertEqual(page.locator("h1").inner_text(), "Controlled audit fixture")
            page.close()
