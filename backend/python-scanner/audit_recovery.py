"""One optional rendering retry for ordinary HTML pages only."""
from contextlib import contextmanager
from scan_diagnostics import emit


def rendering_decision(result, lite, enabled, mode="off", touch=False):
    if not enabled:
        return "disabled"
    if not lite or touch:
        return "unsupported_device_or_scope"
    if result.get("success"):
        return "already_scored"
    if result.get("errorCode") not in {"PAGE_NOT_READY", "EMPTY_DOCUMENT"}:
        return "ineligible_error"
    if result.get("retryAfterSeconds") or result.get("proxyFallbackDeferred"):
        return "server_delay"
    history = result.get("proxyAttempts") or []
    if (mode == "always" or result.get("proxyFallbackAttempted")
            or result.get("requestedProxyCountry") or len(history) > 1
            or any(a.get("requestedCountry") or a.get("proxyEnabled") for a in history)):
        return "proxy_attempted"
    if result.get("directErrorCode") not in (None, result["errorCode"]):
        return "different_direct_failure"
    return "retry"


def rendering_retry(result, lite, enabled):
    return rendering_decision(result, lite, enabled) == "retry"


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
