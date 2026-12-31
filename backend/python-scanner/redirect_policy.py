import ipaddress
import os
import socket
from urllib.parse import urlsplit

from frameset_scope import public_web_url


def permits_quick_redirect(destination, is_lite):
    if not is_lite or os.getenv("SCANNER_FOLLOW_PUBLIC_QUICK_REDIRECTS") != "true":
        return False
    try:
        if not public_web_url(destination):
            return False
        url = urlsplit(destination)
        if url.port not in (None, 80, 443):
            return False
        addresses = socket.getaddrinfo(url.hostname, url.port, type=socket.SOCK_STREAM)
        return bool(addresses) and all(ipaddress.ip_address(address[4][0]).is_global for address in addresses)
    except (OSError, ValueError):
        return False
