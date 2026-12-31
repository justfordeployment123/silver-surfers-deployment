"""Safe structured diagnostics. Never emit raw headers, page bodies or query strings."""
import json
import re
from urllib.parse import urlsplit


def emit(stage, **fields):
    print("Scan diagnostic: " + json.dumps({"stage": stage, **fields}), flush=True)


def transport_reason(error):
    if isinstance(error, str) and re.fullmatch(r"net::[A-Z_0-9]+", error):
        return error[5:]
    match = re.search(r"\b(?:NS_ERROR_|SEC_ERROR_|SSL_ERROR_|ERR_)[A-Z_0-9]+\b", str(error))
    return match[0] if match else ("timeout" if "timeout" in str(error).lower() else ("UNKNOWN_TRANSPORT" if isinstance(error, str) else type(error).__name__))


def response_details(url, status, headers):
    h = {k.lower(): str(v) for k, v in headers.items()}
    challenge = None
    for name, provider in (("cf-mitigated", "cloudflare"), ("x-vercel-mitigated", "vercel"),
                           ("x-amzn-waf-action", "aws-waf")):
        if h.get(name, "").lower() in ("challenge", "captcha"):
            challenge = provider
            break
    retry = h.get("retry-after", "")
    return dict(host=urlsplit(url).hostname, status=status, challenge=challenge,
                server=re.sub(r"[^a-zA-Z0-9 ._/-]", "", h.get("server", ""))[:60],
                retrySeconds=int(retry) if retry.isascii() and retry.isdigit() and len(retry)<10 else None,
                retryHeaderPresent=bool(retry), rateLimitRemainingZero=h.get("ratelimit-remaining",h.get("x-ratelimit-remaining"))=="0",
                cloudflareRayPresent="cf-ray" in h, contentType=h.get("content-type","").split(";")[0][:60])


def observe(page):
    counts = {}
    def failed(request):
        try:
            reason = transport_reason(request.failure)
            key = (request.resource_type, reason)
            counts[key] = counts.get(key, 0) + 1
            if counts[key] == 1:
                emit("request_failed", resource=request.resource_type, reason=reason,
                     navigation=request.is_navigation_request())
        except Exception:
            return
    def response(res):
        try:
            if res.request.is_navigation_request() and res.frame == page.main_frame:
                emit("navigation", **response_details(res.url, res.status, res.headers))
            elif res.status >= 400 and res.request.resource_type in ("script","stylesheet","xhr","fetch"):
                key = (res.request.resource_type, res.status)
                counts[key] = counts.get(key, 0) + 1
                if counts[key] == 1:
                    emit("resource_http_error", resource=key[0], status=key[1])
        except Exception:
            return
    page.on("response", response)
    page.on("requestfailed", failed)
