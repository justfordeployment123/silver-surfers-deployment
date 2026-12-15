import unittest
from types import SimpleNamespace
from unittest.mock import patch
from page_readiness import wait_for_ready


class ReadinessTests(unittest.TestCase):
    def run_gate(self, snapshots, statuses, timeout=5000):
        clock = [0.0]
        index = [0]
        def wait(ms):
            clock[0] += ms / 1000
            index[0] += 1
        page = SimpleNamespace(wait_for_timeout=wait)
        def collect(page):
            return snapshots[min(index[0], len(snapshots)-1)]
        def response():
            return SimpleNamespace(status=statuses[min(index[0], len(statuses)-1)])
        with patch('page_readiness.time.monotonic', side_effect=lambda: clock[0]):
            return wait_for_ready(page, collect, response, timeout)

    def content(self, **changes):
        return dict(dict(title='Website', url='https://example.com/', domCount=100, bodyChars=400, readyState='complete', fontsReady=True, visibleImagesReady=True, stylesReady=True, layoutSignature='1'), **changes)

    def test_stable_content_without_viewport_passes(self):
        self.assertTrue(self.run_gate([self.content()], [200])['auditableReady'])

    def test_challenge_200_never_passes(self):
        r = self.run_gate([self.content(title='Just a moment...')], [200])
        self.assertEqual(r['readinessError'], 'BOT_CHALLENGE')

    def test_challenge_redirect_then_success(self):
        r = self.run_gate([self.content(title='Just a moment...'), self.content(), self.content()], [403, 301, 200])
        self.assertTrue(r['auditableReady'])

    def test_redirect_does_not_pass(self):
        self.assertEqual(self.run_gate([self.content()], [301])['readinessError'], 'REDIRECT_NOT_SETTLED')

    def test_http_error_does_not_pass(self):
        self.assertEqual(self.run_gate([self.content()], [403])['readinessError'], 'HTTP_ERROR')

    def test_fonts_and_loading_block_scoring(self):
        for changes in ({'fontsReady':False}, {'readyState':'loading'}, {'stylesReady':False}, {'visibleImagesReady':False}):
            self.assertFalse(self.run_gate([self.content(**changes)], [200])['auditableReady'])

    def test_layout_change_resets_stability(self):
        r = self.run_gate([self.content(layoutSignature=str(i)) for i in range(12)], [200])
        self.assertFalse(r['auditableReady'])

    # 2026-12-15: heavy sites (Booking, Amtrak, HEB) loaded fully but some
    # lazy images, fonts or stylesheets never finished, so they could never
    # be scored. After a soft wait, real content that has stopped changing is
    # enough. Bot checks, empty pages and errors still never pass.
    def test_loaded_page_with_unfinished_resources_passes_after_soft_wait(self):
        for changes in ({'visibleImagesReady': False}, {'stylesReady': False}, {'fontsReady': False}):
            r = self.run_gate([self.content(**changes)], [200], timeout=45000)
            self.assertTrue(r['auditableReady'], changes)
            self.assertEqual(r['readinessMode'], 'soft')

    def test_fully_ready_page_still_passes_at_once(self):
        r = self.run_gate([self.content()], [200], timeout=45000)
        self.assertTrue(r['auditableReady'])
        self.assertEqual(r['readinessMode'], 'strict')

    def test_soft_pass_needs_the_page_to_stop_changing(self):
        r = self.run_gate([self.content(visibleImagesReady=False, layoutSignature=str(i)) for i in range(200)], [200], timeout=45000)
        self.assertFalse(r['auditableReady'])

    def test_soft_pass_never_lets_through_challenges_or_empty_pages(self):
        for snapshot in (
            self.content(title='Just a moment...', visibleImagesReady=False),
            self.content(domCount=9, bodyChars=0, visibleImagesReady=False),
            self.content(readyState='loading', visibleImagesReady=False),
        ):
            self.assertFalse(self.run_gate([snapshot], [200], timeout=45000)['auditableReady'], snapshot)
        self.assertFalse(self.run_gate([self.content(visibleImagesReady=False)], [403], timeout=45000)['auditableReady'])
        self.assertFalse(self.run_gate([self.content(visibleImagesReady=False)], [301], timeout=45000)['auditableReady'])

    def test_soft_pass_waits_at_least_the_soft_window(self):
        r = self.run_gate([self.content(visibleImagesReady=False)], [200], timeout=45000)
        self.assertGreaterEqual(r['readyAfterSeconds'], 15)
        self.assertLess(r['readyAfterSeconds'], 20)

    def test_carousel_images_off_to_the_side_do_not_count_as_visible(self):
        from pathlib import Path
        source = Path(__file__).with_name('camoufox_auditor.py').read_text(encoding='utf8')
        self.assertIn('r.right <= 0 || r.left >= innerWidth', source)


if __name__ == '__main__':
    unittest.main()
