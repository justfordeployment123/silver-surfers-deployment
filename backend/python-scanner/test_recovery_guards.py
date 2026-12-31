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

class RoutingRegression(unittest.TestCase):
    def test_cox_direct_only_country_pool(self):
        from proxy_fallback import run_with_proxy_fallback
        from audit_recovery import rendering_retry
        from unittest.mock import patch
        attempt = Mock(return_value={"success": False, "errorCode": "PAGE_NOT_READY", "retryAfterSeconds": 0})
        with patch("proxy_fallback.proxy_countries", return_value=["us", "pk", "de"]):
            result = run_with_proxy_fallback(attempt, "fallback")
        attempt.assert_called_once_with(False)
        self.assertEqual(result["directErrorCode"], "PAGE_NOT_READY")
        self.assertTrue(rendering_retry(result, True, True))

    def test_actual_proxy_history_blocks_render_retry(self):
        from audit_recovery import rendering_retry
        for route in ({"proxyFallbackAttempted": True}, {"requestedProxyCountry": "us"},
                      {"proxyAttempts": [{"requestedCountry": "us"}]}, {"retryAfterSeconds": 5},
                      {"directErrorCode": "ACCESS_DENIED"}):
            self.assertFalse(rendering_retry({"errorCode": "PAGE_NOT_READY", **route}, True, True))

    def test_real_chromium_after_direct_readiness_failure(self):
        from unittest.mock import patch
        from camoufox_auditor import run_camoufox_audit_sync
        from audit_recovery import chromium_browser
        from browser_runtime import new_scanner_page
        import os
        def audit(url, *args, **kwargs):
            self.assertFalse(kwargs.get("use_proxy"))
            if not kwargs.get("chromium"):
                return {"success":False,"errorCode":"PAGE_NOT_READY","retryAfterSeconds":0}
            with chromium_browser() as browser:
                page = new_scanner_page(browser,{})
                page.set_content("<main><h1>Cox fixture</h1></main>")
                return {"success":page.locator("h1").inner_text()=="Cox fixture"}
        with patch.dict(os.environ, {"SCANNER_CHROMIUM_RENDER_RETRY":"true","SCANNER_PROXY_MODE":"fallback"}), patch("browser_runtime.browser_options"), patch("proxy_fallback.proxy_countries",return_value=["us","pk","de"]), patch("camoufox_auditor._run_camoufox_audit_once",side_effect=audit) as run:
            result=run_camoufox_audit_sync("https://example.org",{"has_touch":False},True)
            self.assertTrue(result["success"])
            self.assertEqual(run.call_count,2)

    def test_country_pool_does_not_retry_blocked_or_mobile(self):
        from audit_recovery import rendering_decision
        for code in ("BOT_CHALLENGE","ACCESS_DENIED","RATE_LIMITED","PROXY_AUTH_FAILED"):
            self.assertEqual(rendering_decision({"errorCode":code},True,True),"ineligible_error")
        for mode,touch in (("always",False),("fallback",True)):
            self.assertNotEqual(rendering_decision({"errorCode":"PAGE_NOT_READY"},True,True,mode,touch),"retry")
