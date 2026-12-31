"""One optional rendering retry for ordinary HTML pages only."""
from contextlib import contextmanager
from scan_diagnostics import emit


def rendering_retry(result, lite, enabled):
    return bool(enabled and lite and not result.get("success")
                and result.get("errorCode") in {"PAGE_NOT_READY", "EMPTY_DOCUMENT"}
                and not result.get("proxyFallbackAttempted")
                and not result.get("directErrorCode")
                and not result.get("requestedProxyCountry")
                and not result.get("retryAfterSeconds"))


@contextmanager
def chromium_browser():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as runtime:
        browser = runtime.chromium.launch(headless=True)
        try:
            emit("render_browser_ready", engine="chromium", version=browser.version)
            yield browser
        finally:
            browser.close()
