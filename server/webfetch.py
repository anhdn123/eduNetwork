"""Lấy đề từ trang web: máy chủ tải trang theo link giáo viên nhập rồi bóc phần nội dung chính thành văn bản thuần
để chạy qua bộ import đề sẵn có (giống import file .txt).

An toàn (máy chủ đi tải link do người dùng nhập → phải chống SSRF):
- chỉ http/https, cổng 80/443, không có tên người dùng/mật khẩu trong link;
- phân giải tên miền một lần, CHỈ cho địa chỉ công cộng (chặn localhost, mạng nội bộ 10/172.16/192.168, fdaa:: của Fly,
  link-local 169.254 – nơi có dịch vụ metadata…), rồi kết nối thẳng tới đúng địa chỉ đã kiểm (không phân giải lại → chống DNS rebinding);
- tự theo chuyển hướng tối đa 5 lần, mỗi lần kiểm lại như trên; giới hạn 3 MB và thời gian chờ.
Không gửi cookie hay thông tin gì của người dùng tới trang web.
"""
import html as htmlmod
import http.client
import ipaddress
import re
import socket
import ssl
import urllib.parse
from html.parser import HTMLParser

MAX_BYTES = 3_000_000
TIMEOUT = 15
UA = "Mozilla/5.0 (compatible; LearningWithNA/1.0; +import-de)"


class FetchError(Exception):
    pass


# ---------- tải trang ----------
def _check_url(url):
    if not isinstance(url, str) or len(url) > 2000:
        raise FetchError("Link không hợp lệ")
    u = urllib.parse.urlsplit(url.strip())
    if u.scheme not in ("http", "https") or not u.hostname:
        raise FetchError("Chỉ nhận link bắt đầu bằng http:// hoặc https://")
    if u.username or u.password:
        raise FetchError("Link không được chứa tên đăng nhập / mật khẩu")
    try:
        port = u.port or (443 if u.scheme == "https" else 80)
    except ValueError:
        raise FetchError("Link không hợp lệ (cổng)")
    if port not in (80, 443):
        raise FetchError("Chỉ nhận trang web ở cổng chuẩn (80/443)")
    host = u.hostname.rstrip(".").lower()
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise FetchError(f"Không tìm thấy tên miền {host}")
    ips = []
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if getattr(ip, "ipv4_mapped", None):
            ip = ip.ipv4_mapped
        if not ip.is_global or ip.is_multicast:
            raise FetchError("Không được lấy trang trong mạng nội bộ / máy chủ này")
        ips.append(str(ip))
    if not ips:
        raise FetchError(f"Không tìm thấy tên miền {host}")
    path = (u.path or "/") + ("?" + u.query if u.query else "")
    return u.scheme, host, port, ips[0], path


class _HTTP(http.client.HTTPConnection):
    def __init__(self, host, ip, port):
        super().__init__(host, port, timeout=TIMEOUT)
        self._ip = ip

    def connect(self):
        self.sock = socket.create_connection((self._ip, self.port), self.timeout)


class _HTTPS(http.client.HTTPSConnection):
    def __init__(self, host, ip, port):
        super().__init__(host, port, timeout=TIMEOUT, context=ssl.create_default_context())
        self._ip = ip

    def connect(self):
        sock = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def fetch(url):
    """Trả về (url cuối cùng, html dạng str). Ném FetchError với thông báo tiếng Việt."""
    for _ in range(6):
        scheme, host, port, ip, path = _check_url(url)
        conn = (_HTTPS if scheme == "https" else _HTTP)(host, ip, port)
        try:
            conn.request("GET", path, headers={"Host": host if port in (80, 443) else f"{host}:{port}", "User-Agent": UA,
                                               "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9", "Accept-Language": "vi,en;q=0.5",
                                               "Accept-Encoding": "identity"})
            r = conn.getresponse()
            if r.status in (301, 302, 303, 307, 308):
                loc = r.getheader("Location")
                if not loc:
                    raise FetchError("Trang chuyển hướng không hợp lệ")
                url = urllib.parse.urljoin(url, loc)
                continue
            if r.status != 200:
                raise FetchError(f"Trang trả về lỗi {r.status}" + (" (trang chặn máy chủ tải tự động)" if r.status in (401, 403, 429) else ""))
            ctype = (r.getheader("Content-Type") or "").lower()
            if ctype and not re.search(r"text/html|application/xhtml|text/plain", ctype):
                raise FetchError("Link không phải trang web (ví dụ file PDF/ảnh) — hãy tải file về rồi dùng Import đề")
            data = r.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise FetchError("Trang quá lớn (trên 3 MB)")
            m = re.search(r"charset=([\w-]+)", ctype) or re.search(rb"<meta[^>]+charset=[\"']?([\w-]+)", data[:4000], re.I)
            enc = (m.group(1).decode() if isinstance(m.group(1), bytes) else m.group(1)) if m else "utf-8"
            try:
                text = data.decode(enc, errors="replace")
            except LookupError:
                text = data.decode("utf-8", errors="replace")
            return url, text if "html" in ctype or not ctype or "<" in text[:2000] else htmlmod.escape(text).replace("\n", "<br>")
        except (OSError, http.client.HTTPException) as e:
            if isinstance(e, ssl.SSLError):
                raise FetchError("Không kết nối an toàn được tới trang (lỗi chứng chỉ HTTPS)")
            raise FetchError("Không tải được trang (hết thời gian chờ hoặc mất kết nối)")
        finally:
            conn.close()
    raise FetchError("Trang chuyển hướng quá nhiều lần")


def fetch_bytes(url, max_bytes=15_000_000, accept="*/*"):
    """Tải nhị phân (PDF, Word…): trả (url cuối cùng, content-type, bytes). Cùng kiểm tra SSRF với fetch() ở MỌI lần chuyển hướng."""
    for _ in range(6):
        scheme, host, port, ip, path = _check_url(url)
        conn = (_HTTPS if scheme == "https" else _HTTP)(host, ip, port)
        try:
            conn.request("GET", path, headers={"Host": host if port in (80, 443) else f"{host}:{port}", "User-Agent": UA,
                                               "Accept": accept, "Accept-Language": "vi,en;q=0.5", "Accept-Encoding": "identity"})
            r = conn.getresponse()
            if r.status in (301, 302, 303, 307, 308):
                loc = r.getheader("Location")
                if not loc:
                    raise FetchError("Trang chuyển hướng không hợp lệ")
                url = urllib.parse.urljoin(url, loc)
                continue
            if r.status != 200:
                raise FetchError(f"Trang trả về lỗi {r.status}" + (" (trang chặn máy chủ tải tự động)" if r.status in (401, 403, 429) else ""))
            data = r.read(max_bytes + 1)
            if len(data) > max_bytes:
                raise FetchError(f"File quá lớn (trên {max_bytes // 1_000_000} MB)")
            return url, (r.getheader("Content-Type") or "").lower(), data
        except (OSError, http.client.HTTPException) as e:
            if isinstance(e, ssl.SSLError):
                raise FetchError("Không kết nối an toàn được tới trang (lỗi chứng chỉ HTTPS)")
            raise FetchError("Không tải được file (hết thời gian chờ hoặc mất kết nối)")
        finally:
            conn.close()
    raise FetchError("Trang chuyển hướng quá nhiều lần")


# ---------- bóc nội dung chính ----------
SKIP = {"script", "style", "noscript", "template", "svg", "iframe", "head", "nav", "footer", "header", "aside", "form",
        "button", "select", "textarea", "object", "embed", "video", "audio", "canvas", "map"}
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
BLOCK = {"p", "div", "li", "ul", "ol", "tr", "table", "tbody", "thead", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article",
         "main", "blockquote", "pre", "dd", "dt", "dl", "figure", "figcaption", "center", "hr", "br", "caption"}
JUNK = re.compile(r"(^|[\s_-])(menu|sidebar|side-bar|breadcrumb|comment|share|social|related|advert|ads?|banner|popup|modal|cookie|footer|header|navbar|login|signup|rating|vote|toolbar|pagination|widget)([\s_-]|$)", re.I)
SUP = str.maketrans("0123456789+-=()n", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ")
SUB = str.maketrans("0123456789+-=()", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎")


class _Node:
    __slots__ = ("tag", "attrs", "kids", "parent")

    def __init__(self, tag, attrs, parent):
        self.tag, self.attrs, self.kids, self.parent = tag, attrs, [], parent


class _Tree(HTMLParser):
    """Dựng cây phần tử đơn giản, chịu được HTML viết không chuẩn (thẻ không đóng, đóng sai thứ tự)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = _Node("root", {}, None)
        self.cur = self.root
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self._in_title = True
        a = {k: (v or "") for k, v in attrs}
        if tag in ("p", "li", "tr", "td", "th", "dt", "dd", "option"):   # tự đóng thẻ cùng loại đang mở (HTML cho phép bỏ thẻ đóng)
            n = self.cur
            while n is not self.root and n.tag not in ("table", "ul", "ol", "div", "body", "dl"):
                if n.tag == tag or (tag in ("td", "th") and n.tag in ("td", "th")):
                    self.cur = n.parent
                    break
                n = n.parent
        node = _Node(tag, a, self.cur)
        self.cur.kids.append(node)
        if tag not in VOID:
            self.cur = node

    def handle_startendtag(self, tag, attrs):
        self.cur.kids.append(_Node(tag, {k: (v or "") for k, v in attrs}, self.cur))

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is not self.root:
            self.cur = n.parent

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        self.cur.kids.append(data)


def _junk(n):
    if n.tag in SKIP:
        return True
    if "hidden" in n.attrs or re.search(r"display\s*:\s*none", n.attrs.get("style", ""), re.I):
        return True
    if n.attrs.get("aria-hidden") == "true" or n.attrs.get("role") in ("navigation", "banner", "contentinfo", "complementary"):
        return True
    return bool(JUNK.search(n.attrs.get("class", "") + " " + n.attrs.get("id", "")))


def _measure(n, stats):
    """Đếm chữ (không tính chữ trong link) của mọi phần tử; bỏ qua phần tử rác."""
    t = ln = 0
    for k in n.kids:
        if isinstance(k, str):
            t += len(k.strip())
        elif not _junk(k):
            a, b = _measure(k, stats)
            t += a
            ln += b if k.tag != "a" else a
    stats[id(n)] = (t, ln)
    return t, ln


def _main(root):
    """Phần tử sâu nhất còn giữ ≥ 75% chữ (không tính chữ link) của cả trang — thường là khung bài viết / đề."""
    stats = {}
    _measure(root, stats)
    total = max(1, stats[id(root)][0] - stats[id(root)][1])
    best = root
    while True:
        nxt = None
        for k in best.kids:
            if isinstance(k, _Node) and not _junk(k):
                t, ln = stats.get(id(k), (0, 0))
                if t - ln >= 0.75 * total:
                    nxt = k
                    break
        if not nxt:
            return best, stats
        best = nxt


def _txt(n):
    return "".join(k if isinstance(k, str) else _txt(k) for k in n.kids)


def _math(n):
    """MathML → công thức một dòng: phân số a/b, √(…), x², hệ phương trình {…; …}. Đủ để đọc và để bộ import nhận phương án."""
    kids = [k for k in n.kids if isinstance(k, _Node)]
    tag = n.tag
    if tag in ("mi", "mn", "mo", "mtext", "ms"):
        return _txt(n).strip()
    if tag == "mspace":
        return " "
    if tag in ("annotation", "annotation-xml", "none", "mprescripts"):
        return ""
    if tag == "semantics":
        return _math(kids[0]) if kids else ""
    r = [_math(k) for k in kids]
    wrap = lambda s: s if re.fullmatch(r"[\w.,²³√π∞]+", s) else "(" + s + ")"
    if tag == "mfrac" and len(r) == 2:
        return wrap(r[0]) + "/" + wrap(r[1])
    if tag == "msqrt":
        return "√" + wrap("".join(r))
    if tag == "mroot" and len(r) == 2:
        return ("∛" if r[1] == "3" else r[1] + "√") + wrap(r[0])
    if tag == "msup" and len(r) == 2:
        return r[0] + (r[1].translate(SUP) if re.fullmatch(r"[0-9+\-=()n]{1,6}", r[1]) else "^" + wrap(r[1]))
    if tag == "msub" and len(r) == 2:
        return r[0] + (r[1].translate(SUB) if re.fullmatch(r"[0-9+\-=()]{1,6}", r[1]) else "_" + wrap(r[1]))
    if tag == "msubsup" and len(r) == 3:
        return r[0] + (r[1].translate(SUB) if re.fullmatch(r"[0-9]{1,4}", r[1]) else "_" + wrap(r[1])) + (r[2].translate(SUP) if re.fullmatch(r"[0-9+\-n]{1,4}", r[2]) else "^" + wrap(r[2]))
    if tag in ("mover", "munder", "munderover") and r:
        return " ".join(x for x in r if x)
    if tag == "mfenced":
        op, cl = n.attrs.get("open", "("), n.attrs.get("close", ")")
        if op == "{" and not cl:
            cl = "}"
        sep = n.attrs.get("separators", ",")
        return op + (sep[:1] + " " if sep else "").join(r) + cl
    if tag == "mtable":
        return "; ".join(x for x in r if x)
    if tag == "mtr":
        return " ".join(x for x in r if x)
    return "".join(r)


def _img_text(a, title=""):
    alt = (a.get("alt") or a.get("title") or "").strip()
    if alt and len(alt) <= 200 and alt != title and not re.search(r"\.(png|jpe?g|gif|webp|svg)$|^(image|img|hình|ảnh|photo)\s*\d*$", alt, re.I):
        return alt, False
    return "[hình]", True


def _render(n, out, st):
    for k in n.kids:
        if isinstance(k, str):
            out.append(re.sub(r"\s+", " ", k))
            continue
        if _junk(k):
            continue
        tag = k.tag
        if tag == "math":
            out.append(" " + _math(k) + " ")
            continue
        if tag == "img":
            t, missing = _img_text(k.attrs, st["title"])
            st["img"] += missing
            out.append(" " + t + " ")
            continue
        if tag in ("sup", "sub"):
            inner = []
            _render(k, inner, st)
            s = "".join(inner).strip()
            out.append(s.translate(SUP if tag == "sup" else SUB) if re.fullmatch(r"[0-9+\-=()n]{1,6}", s) else ("^" if tag == "sup" else "_") + s)
            continue
        t, ln = st["stats"].get(id(k), (0, 0))
        if tag in BLOCK and t and t == ln and tag not in ("table", "tbody", "thead"):   # khối chỉ toàn link (menu, “bài liên quan”, trang trước/sau): bỏ
            continue
        if tag in ("td", "th"):
            out.append(" ")
        if tag in BLOCK:
            out.append("\n")
        _render(k, out, st)
        if tag in BLOCK:
            out.append("\n")
        elif tag in ("td", "th"):
            out.append(" ")


def extract(html, url=""):
    """HTML → {"title", "text", "missing_images"}: văn bản thuần, mỗi khối một dòng, giữ thứ tự câu / phương án."""
    p = _Tree()
    try:
        p.feed(html)
        p.close()
    except Exception:   # HTML hỏng nặng: dùng phần đã đọc được
        pass
    body = next((k for k in p.root.kids if isinstance(k, _Node) and k.tag == "html"), p.root)
    body = next((k for k in body.kids if isinstance(k, _Node) and k.tag == "body"), body)
    main, stats = _main(body)
    title = re.sub(r"\s+", " ", p.title).strip()[:150] or urllib.parse.urlsplit(url).hostname or "Trang web"
    out, st = [], {"img": 0, "title": title.split(" | ")[0].strip(), "stats": stats}
    _render(main, out, st)
    lines = [re.sub(r"[ \t ]+", " ", ln).strip() for ln in "".join(out).split("\n")]
    text, blank = [], 0
    for ln in lines:
        if ln:
            text.append(ln)
            blank = 0
        elif not blank and text:
            text.append("")
            blank = 1
    return {"title": title, "text": "\n".join(text).strip(), "missing_images": st["img"]}
