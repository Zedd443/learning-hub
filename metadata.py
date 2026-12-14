import socket, ipaddress, http.client, ssl, json
from urllib.parse import urlsplit, urljoin, urlencode
from bs4 import BeautifulSoup


def fetch(url, depth=0):
    parts = urlsplit(url)
    if (
        depth > 4
        or parts.scheme not in ("http", "https")
        or parts.port not in (None, 80, 443)
        or parts.username
        or not parts.hostname
    ):
        raise ValueError("Unsupported source")
    host = parts.hostname.encode("idna").decode()
    port = parts.port or (443 if parts.scheme == "https" else 80)
    address = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)[0][4][0]
    ip = ipaddress.ip_address(address)
    if not ip.is_global or ip.is_multicast or ip.is_reserved:
        raise ValueError("Public sites only")
    # Connect to the verified address, retaining the original TLS host.
    connection = http.client.HTTPConnection(host, port, timeout=6)
    try:
        connection.sock = socket.create_connection((address, port), timeout=6)
        if parts.scheme == "https":
            connection.sock = ssl.create_default_context().wrap_socket(
                connection.sock, server_hostname=host
            )
        connection.request(
            "GET",
            (parts.path or "/") + ("?" + parts.query if parts.query else ""),
            headers={"User-Agent": "LearningHub/1.0", "Host": host},
        )
        response = connection.getresponse()
        if response.status in (301, 302, 303, 307, 308):
            return fetch(urljoin(url, response.getheader("Location")), depth + 1)
        if response.status != 200:
            raise ValueError("Source unavailable")
        return response.read(750000), response.getheader("Content-Type", ""), url
    finally:
        connection.close()


def metadata(url):
    host = urlsplit(url).hostname or ""
    if host in ("youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"):
        data = json.loads(
            fetch(
                "https://www.youtube.com/oembed?"
                + urlencode(dict(url=url, format="json"))
            )[0]
        )
        return dict(
            title=data["title"],
            thumbnail=data["thumbnail_url"],
            institution=data["author_name"],
            type="Video lecture",
        )
    body, mime, final = fetch(url)
    if "pdf" in mime or mime.startswith("video/"):
        return dict(
            type="PDF" if "pdf" in mime else "Video lecture",
            title=urlsplit(final).path.split("/")[-1],
            institution=host,
        )
    soup = BeautifulSoup(body, "html.parser")

    def meta(name):
        el = soup.find("meta", property=name) or soup.find("meta", attrs={"name": name})
        return el.get("content", "") if el else ""

    image = meta("og:image") or meta("twitter:image")
    return dict(
        title=meta("og:title")
        or (soup.title.get_text(strip=True) if soup.title else ""),
        description=meta("og:description") or meta("description"),
        thumbnail=urljoin(final, image) if image else "",
        institution=meta("og:site_name") or host,
        instructor=meta("author"),
        type="Video lecture" if meta("og:type").startswith("video") else "Article",
    )
