"""Bounded readiness gate; challenges and partial documents are not audit targets."""
import time


def is_challenge(metrics):
    title = str(metrics.get("title", "")).strip().lower()
    return title in {"just a moment...", "just a moment", "checking your browser", "attention required! | cloudflare", "vercel security checkpoint"} or bool(metrics.get("challengeDetected"))


def response_is_challenge(response):
    headers = getattr(response, "headers", {}) or {}
    return isinstance(headers, dict) and any(
        str(headers.get(key, "")).lower() in {"challenge", "captcha"}
        for key in ("x-vercel-mitigated", "cf-mitigated", "x-amzn-waf-action")
    )


def is_empty_document(metrics, status, has_frames):
    return (status == 200 and not has_frames
            and metrics.get("readyState") == "complete"
            and metrics.get("bodyChars") == 0
            and 0 < metrics.get("domCount", 0) <= 10
            and all(metrics.get(key, 0) == 0 for key in ("links", "buttons", "controls", "media", "headings")))


# After SOFT_AFTER_MS, a page with real content that has been loaded and
# unchanged for SOFT_STABLE_MS is audited even if some resources never finish
# (lazy carousel images, a stylesheet or font that fails to load). Heavy sites
# otherwise never pass (2026-12-15: Booking, Amtrak, HEB, Oura). Challenges,
# empty documents, redirects and HTTP errors still never pass.
SOFT_AFTER_MS = 15000
SOFT_STABLE_MS = 3000


def wait_for_ready(page, collect, latest_response, timeout_ms=45000):
    started = time.monotonic()
    deadline = started + timeout_ms / 1000
    extended = False
    previous = None
    stable_since = None
    soft_previous = None
    soft_stable_since = None
    metrics = {}

    def ready(mode):
        pending = [name for name in ("fontsReady", "visibleImagesReady", "stylesReady") if not metrics.get(name, False)]
        return {**metrics, "auditableReady": True, "readinessMode": mode,
                "readyAfterSeconds": round(time.monotonic() - started, 1), "pendingResources": pending}

    while True:
        metrics = collect(page)
        response = latest_response()
        status = int(getattr(response, "status", 0) or 0)
        challenge = is_challenge(metrics) or response_is_challenge(response)
        reason = "PAGE_NOT_READY"
        if challenge:
            reason = "BOT_CHALLENGE"
        elif status >= 400:
            return {**metrics, "auditableReady": False, "readinessError": "HTTP_ERROR"}
        elif 300 <= status < 400:
            reason = "REDIRECT_NOT_SETTLED"
        else:
            content = int(metrics.get("domCount", 0)) >= 25 or int(metrics.get("bodyChars", 0)) >= 300
            loaded = metrics.get("readyState") in {"interactive", "complete"}
            resources = metrics.get("fontsReady", False) and metrics.get("visibleImagesReady", False) and metrics.get("stylesReady", False)
            signature = (metrics.get("url"), metrics.get("domCount"), metrics.get("bodyChars"), metrics.get("layoutSignature"), status)
            if content and loaded and resources:
                if signature != previous:
                    stable_since = time.monotonic()
                elif stable_since is not None and time.monotonic() - stable_since >= 1.5:
                    return ready("strict")
                previous = signature
            else:
                previous, stable_since = None, None
            if content and loaded:
                if signature != soft_previous:
                    soft_stable_since = time.monotonic()
                elif (soft_stable_since is not None
                      and time.monotonic() - started >= SOFT_AFTER_MS / 1000
                      and time.monotonic() - soft_stable_since >= SOFT_STABLE_MS / 1000):
                    return ready("soft")
                soft_previous = signature
            else:
                soft_previous, soft_stable_since = None, None
        if challenge or 300 <= status < 400:
            previous, stable_since = None, None
            soft_previous, soft_stable_since = None, None
        if time.monotonic() >= deadline:
            if (not extended and timeout_ms == 45000 and status == 200 and not challenge
                    and metrics.get("readyState") == "loading" and metrics.get("bodyChars", 0) >= 1500):
                from scan_diagnostics import emit
                emit("readiness_extension", seconds=10, bodyChars=metrics["bodyChars"])
                deadline += 10
                extended = True
                page.wait_for_timeout(500)
                continue
            return {**metrics, "auditableReady": False, "readinessError": reason}
        try:
            page.wait_for_timeout(500)
        except Exception:
            return {**metrics, "auditableReady": False, "readinessError": "PAGE_CLOSED"}

