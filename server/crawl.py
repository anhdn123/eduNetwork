"""Cào đề: quét các trang nguồn (do quản trị viên khai báo), tìm bài đăng đề, lấy file đề (PDF / Word / Google Drive / trang HTML).

An toàn:
- mọi lượt tải đi qua webfetch (chống SSRF ở mọi lần chuyển hướng), cách nhau ≥ 1 giây cùng một máy chủ, tôn trọng robots.txt;
- ngân sách mỗi lượt quét: ≤ 25 request, ≤ 40 giây;
- chế độ fixture để kiểm thử: chỉ bật khi đặt biến môi trường LBAI_CRAWL_FIXTURE (thư mục); khi đó host `crawl-fixture.test`
  được phục vụ từ thư mục đó, host khác vẫn đi mạng thật.
"""
import html as htmlmod
import io
import os
import re
import threading
import time
import urllib.parse
import zipfile
import xml.etree.ElementTree as ET

from . import webfetch

FetchError = webfetch.FetchError

CATS = [
    {"id": "ks", "name": "Đề khảo sát đầu năm", "grades": list(range(6, 13))},
    {"id": "gk1", "name": "Đề giữa kỳ 1", "grades": list(range(6, 13))},
    {"id": "ck1", "name": "Đề cuối kỳ 1", "grades": list(range(6, 13))},
    {"id": "gk2", "name": "Đề giữa kỳ 2", "grades": list(range(6, 13))},
    {"id": "ck2", "name": "Đề cuối kỳ 2", "grades": list(range(6, 13))},
    {"id": "ts10hp", "name": "Đề thi thử vào 10 · cấu trúc Hải Phòng", "grades": [9]},
    {"id": "ts10hy", "name": "Đề thi thử vào 10 · cấu trúc Hưng Yên", "grades": [9]},
    {"id": "tnthpt", "name": "Đề thi thử tốt nghiệp THPT", "grades": [12]},
]
SUBJECTS = ["Toán", "Vật lí", "Hóa học", "Sinh học", "Ngữ văn", "Tiếng Anh", "Lịch sử", "Địa lí", "Tin học", "GDCD"]
_CAT = {c["id"]: c for c in CATS}

MAX_FILE = 15_000_000
MAX_REQUESTS = 25
MAX_SECONDS = 40
MIN_GAP = 1.0
FIXTURE_HOST = "crawl-fixture.test"
BOT_TOKEN = "learningwithna"


import unicodedata


def _ascii(t):
    t = unicodedata.normalize("NFD", (t or "").lower()).replace("đ", "d")
    return "".join(ch for ch in t if unicodedata.category(ch) != "Mn")


# Lọc bài theo danh mục (so trên tiêu đề + đường dẫn đã bỏ dấu): trang chuyên mục của nhiều web gộp lẫn nhiều loại đề
_K = r"(?:ki|ky|hk|hoc ?ki|hoc ?ky)"
CAT_RX = {
    "ks": re.compile(r"khao[ -]sat|dau[ -]nam|chat[ -]luong[ -]dau"),
    "gk1": re.compile(r"giua[ -]?(?:hoc[ -]?)?(?:ki|ky|hk)[ -]?(?:1|i)\b|giua[ -]?hk1|giua[ -]?hki\b"),
    "gk2": re.compile(r"giua[ -]?(?:hoc[ -]?)?(?:ki|ky|hk)[ -]?(?:2|ii)\b|giua[ -]?hk2|giua[ -]?hkii\b"),
    "ck1": re.compile(r"(?<!giua )(?<!giua-)(?:cuoi[ -]?(?:hoc[ -]?)?(?:ki|ky|hk)[ -]?(?:1|i)\b|(?<!giua )(?<!giua-)\b(?:hoc[ -]?(?:ki|ky)|hk)[ -]?(?:1|i)\b)"),
    "ck2": re.compile(r"(?<!giua )(?<!giua-)(?:cuoi[ -]?(?:hoc[ -]?)?(?:ki|ky|hk)[ -]?(?:2|ii)\b|(?<!giua )(?<!giua-)\b(?:hoc[ -]?(?:ki|ky)|hk)[ -]?(?:2|ii)\b)"),
    "ts10hp": re.compile(r"(?:vao[ -](?:lop[ -])?10|tuyen[ -]sinh).*hai[ -]phong|hai[ -]phong.*(?:vao[ -](?:lop[ -])?10|tuyen[ -]sinh)"),
    "ts10hy": re.compile(r"(?:vao[ -](?:lop[ -])?10|tuyen[ -]sinh).*hung[ -]yen|hung[ -]yen.*(?:vao[ -](?:lop[ -])?10|tuyen[ -]sinh)"),
    "tnthpt": re.compile(r"tot[ -]nghiep|thpt[ -]quoc[ -]gia|thpt[ -]qg|thi[ -]thu[ -](?:tn|thpt)"),
}
CAT_SKIP = re.compile(r"\bhsg\b|hoc[ -]sinh[ -]gioi|de[ -]cuong")


def cat_match(cat, title, url=""):
    """Bài có đúng loại đề của danh mục không (bỏ đề HSG, đề cương)."""
    t = _ascii(title) + " " + _ascii(urllib.parse.unquote(urllib.parse.urlsplit(url).path))
    if CAT_SKIP.search(t):
        return False
    rx = CAT_RX.get(cat)
    if not rx or rx.search(t):
        return True
    if any(r.search(t) for k, r in CAT_RX.items() if k != cat):   # rõ là loại đề khác
        return False
    if cat in ("ks", "gk1", "ck1", "gk2", "ck2") and re.search(r"thi[ -]thu|vao[ -](?:lop[ -])?10|tuyen[ -]sinh", t):
        return False
    return True   # tiêu đề chung chung (ví dụ “Đề kiểm tra Toán 9”): giữ, vì trang chuyên mục thường đã đúng loại


def cat_name(cid):
    return _CAT[cid]["name"] if cid in _CAT else ""


def cat_ok(cid, grade):
    try:
        return cid in _CAT and int(grade) in _CAT[cid]["grades"]
    except (TypeError, ValueError):
        return False


# ---------- tải (có thể thay thế khi kiểm thử) ----------
def _fixture_file(url):
    """Trả đường dẫn file fixture cho URL thuộc host fixture; None nếu không áp dụng; '' nếu bị chặn/không có."""
    root = os.environ.get("LBAI_CRAWL_FIXTURE")
    if not root:
        return None
    u = urllib.parse.urlsplit(url)
    if (u.hostname or "").lower() != FIXTURE_HOST or u.scheme not in ("http", "https"):
        return None
    rel = urllib.parse.unquote(u.path or "/")
    if rel.endswith("/"):
        rel += "index.html"
    parts = [p for p in rel.split("/") if p]
    if any(p in ("..", ".") or "\\" in p or ":" in p for p in parts):
        return ""
    root = os.path.realpath(root)
    full = os.path.realpath(os.path.join(root, *parts))
    if not (full == root or full.startswith(root + os.sep)) or not os.path.isfile(full):
        return ""
    return full


_FX_TYPES = {".html": "text/html; charset=utf-8", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8",
             ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}


def _default_get(url):
    fx = _fixture_file(url)
    if fx is None:
        return webfetch.fetch(url)
    if not fx:
        raise FetchError("Trang trả về lỗi 404")
    ext = os.path.splitext(fx)[1].lower()
    if ext not in (".html", ".txt"):
        raise FetchError("Link không phải trang web (ví dụ file PDF/ảnh) — hãy tải file về rồi dùng Import đề")
    with open(fx, "rb") as f:
        text = f.read().decode("utf-8", errors="replace")
    return url, text if ext == ".html" else htmlmod.escape(text).replace("\n", "<br>")


def _default_get_bytes(url, max_bytes=MAX_FILE, accept="*/*"):
    fx = _fixture_file(url)
    if fx is None:
        return webfetch.fetch_bytes(url, max_bytes, accept)
    if not fx:
        raise FetchError("Trang trả về lỗi 404")
    with open(fx, "rb") as f:
        data = f.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise FetchError(f"File quá lớn (trên {max_bytes // 1_000_000} MB)")
    return url, _FX_TYPES.get(os.path.splitext(fx)[1].lower(), "application/octet-stream"), data


GET = _default_get              # (url) -> (url cuối, html str)
GET_BYTES = _default_get_bytes  # (url, max_bytes, accept) -> (url cuối, content-type, bytes)


# ---------- ngân sách + giãn cách ----------
class OutOfBudget(Exception):
    pass


_last_hit = {}
_hit_lock = threading.Lock()


def _throttle(url):
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    if host == FIXTURE_HOST and os.environ.get("LBAI_CRAWL_FIXTURE"):
        return
    with _hit_lock:
        wait = _last_hit.get(host, 0) + MIN_GAP - time.time()
        _last_hit[host] = time.time() + max(0, wait)   # đặt chỗ trước để luồng khác cùng host cũng phải chờ
    if wait > 0:
        time.sleep(wait)


class Budget:
    def __init__(self, max_requests=MAX_REQUESTS, max_seconds=MAX_SECONDS):
        self.left, self.deadline = max_requests, time.time() + max_seconds

    def _use(self, url):
        if self.left <= 0 or time.time() >= self.deadline:
            raise OutOfBudget()
        self.left -= 1
        _throttle(url)
        if time.time() >= self.deadline:
            raise OutOfBudget()

    def text(self, url):
        self._use(url)
        return GET(url)

    def raw(self, url, max_bytes=MAX_FILE, accept="*/*"):
        self._use(url)
        return GET_BYTES(url, max_bytes, accept)


# ---------- robots.txt ----------
_robots = {}   # "scheme://host" -> (thời điểm, [(allow, pattern)])
ROBOTS_TTL = 3600


def _parse_robots(text):
    groups, cur, in_rules = [], None, False
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        k, v = (s.strip() for s in line.split(":", 1))
        k = k.lower()
        if k == "user-agent":
            if cur is None or in_rules:
                cur = {"agents": [], "rules": []}
                groups.append(cur)
                in_rules = False
            cur["agents"].append(v.lower())
        elif k in ("allow", "disallow") and cur is not None:
            in_rules = True
            if v:   # Disallow: (rỗng) = cho phép tất cả → bỏ qua
                cur["rules"].append((k == "allow", v))
    specific = [g for g in groups if any(a and a != "*" and a in webfetch.UA.lower() + " " + BOT_TOKEN for a in g["agents"])]
    star = [g for g in groups if "*" in g["agents"]]
    chosen = specific or star
    return [r for g in chosen for r in g["rules"]]


def _rule_match(pattern, target):
    end = pattern.endswith("$")
    pat = pattern[:-1] if end else pattern
    rx = ".*".join(re.escape(p) for p in pat.split("*"))
    return re.match(rx + ("$" if end else ""), target) is not None


def robots_allowed(url, get):
    """get(url) -> (url, text). robots 404 / lỗi mạng → cho phép. Luật dài nhất thắng; bằng nhau thì Allow thắng."""
    u = urllib.parse.urlsplit(url)
    key = f"{u.scheme}://{(u.hostname or '').lower()}"
    ent = _robots.get(key)
    if not ent or time.time() - ent[0] > ROBOTS_TTL:
        try:
            _, txt = get(f"{key}/robots.txt")
            txt = re.sub(r"<br\s*/?>", "\n", txt) if "<br" in txt[:5000] and "\n" not in txt[:5000] else txt
            rules = _parse_robots(htmlmod.unescape(txt))
        except (FetchError, OSError, ValueError):
            rules = []
        ent = _robots[key] = (time.time(), rules)
    target = (u.path or "/") + ("?" + u.query if u.query else "")
    best = None
    for allow, pat in ent[1]:
        if _rule_match(pat, target):
            score = (len(pat), allow)
            if best is None or score > best:
                best = score
    return True if best is None else best[1]


# ---------- tìm bài và file đề ----------
BAD_PATH = re.compile(r"/(tag|tags|category|categories|chuyen-muc|danh-muc|page|author|feed|wp-admin|wp-content|wp-json|search|tim-kiem|login|dang-nhap|thanh-vien)(/|$)|/feed/?$", re.I)
BAD_EXT = re.compile(r"\.(jpe?g|png|gif|webp|svg|ico|pdf|docx?|xlsx?|pptx?|zip|rar|xml|css|js|mp4|mp3)$", re.I)
KEY_TEXT = re.compile(r"đề|kiểm tra|khảo sát|\bthi\b|\bde\b", re.I)
KEY_SLUG = re.compile(r"(^|[-/_])(de|thi|kiem-tra|khao-sat|dethi|dekiemtra)([-/_.]|$)", re.I)
NAV_TAGS = {"nav", "header", "footer", "aside", "script", "style", "noscript", "template", "head"}


def _walk(root):
    """Duyệt cây (không đệ quy): (node, in_main, in_nav)."""
    st = [(root, False, False)]
    while st:
        n, im, inav = st.pop()
        yield n, im, inav
        kids = [k for k in n.kids if isinstance(k, webfetch._Node)]
        im2 = im or n.tag in ("main", "article") or bool(re.search(r"content|entry|post-body", n.attrs.get("class", "") + " " + n.attrs.get("id", ""), re.I))
        inav2 = inav or n.tag in NAV_TAGS
        for k in reversed(kids):
            st.append((k, im2, inav2))


def _tree(html):
    p = webfetch._Tree()
    try:
        p.feed(html)
        p.close()
    except Exception:
        pass
    return p


def _plain(n):
    return re.sub(r"\s+", " ", webfetch._txt(n)).strip()


def _norm_host(h):
    h = (h or "").lower()
    return h[4:] if h.startswith("www.") else h


def find_posts(html, base_url, grade=None):
    """Danh sách (url, tiêu đề) bài đăng đề cùng host với trang danh mục; link nằm trong vùng nội dung chính đứng trước."""
    base = urllib.parse.urlsplit(base_url)
    found, order = {}, []
    for n, im, inav in _walk(_tree(html).root):
        if n.tag != "a" or inav:
            continue
        href = (n.attrs.get("href") or "").strip()
        if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        u = urllib.parse.urlsplit(urllib.parse.urljoin(base_url, href))
        if u.scheme not in ("http", "https") or _norm_host(u.hostname) != _norm_host(base.hostname):
            continue
        path = urllib.parse.unquote(u.path or "/")
        if path in ("", "/") or BAD_PATH.search(path) or BAD_EXT.search(path):
            continue
        clean = urllib.parse.urlunsplit((u.scheme, u.netloc.lower(), u.path, u.query, ""))
        if clean.rstrip("/") == base_url.split("#")[0].rstrip("/"):
            continue
        text = _plain(n)
        slug = path.strip("/").split("/")[-1].lower()
        if not (KEY_TEXT.search(text) or KEY_SLUG.search(slug)):
            continue
        if grade:
            nums = {int(x) for x in re.findall(r"(?:lớp|lop)[\s-]*(\d{1,2})", (text + " " + slug).lower())}
            if nums and int(grade) not in nums:
                continue
        if clean in found:
            if not found[clean][0] and text:
                found[clean][0] = text
            found[clean][1] = found[clean][1] or im
            continue
        found[clean] = [text, im]
        order.append(clean)
    main = [u for u in order if found[u][1]]
    rest = [u for u in order if not found[u][1]]
    out = []
    for u in main + rest:
        title = found[u][0] or urllib.parse.unquote(urllib.parse.urlsplit(u).path.strip("/").split("/")[-1]).replace("-", " ").strip().capitalize()
        out.append((u, title[:150]))
    return out[:60]


DRIVE_ID = [
    re.compile(r"drive\.google\.com/file/(?:u/\d+/)?d/([\w-]{10,})", re.I),
    re.compile(r"drive\.google\.com/open\?(?:[^\"'\s#]*&(?:amp;)?)?id=([\w-]{10,})", re.I),
    re.compile(r"(?:docs|drive)\.google\.com/uc\?(?:[^\"'\s#]*&(?:amp;)?)?id=([\w-]{10,})", re.I),
]


def drive_id(url):
    for rx in DRIVE_ID:
        m = rx.search(htmlmod.unescape(url or ""))
        if m:
            return m.group(1)
    return ""


def find_files(html, page_url):
    """[(kind, url)]: pdf / docx / drive; không có file mà trang có ≥ 5 dòng 'Câu n' thì ('html', page_url). Tối đa 3."""
    tree = _tree(html)
    out, seen = [], set()

    def add(kind, url):
        if url not in seen and len(out) < 3:
            seen.add(url)
            out.append((kind, url))
    for n, _, _ in _walk(tree.root):
        for attr in ("href", "src", "data", "data-src", "data-url"):
            v = (n.attrs.get(attr) or "").strip()
            if not v or v.startswith(("#", "javascript:", "mailto:")):
                continue
            did = drive_id(v)
            if did:
                add("drive", f"https://drive.google.com/file/d/{did}/view")
                continue
            u = urllib.parse.urlsplit(urllib.parse.urljoin(page_url, v))
            if u.scheme not in ("http", "https"):
                continue
            ext = os.path.splitext(urllib.parse.unquote(u.path).lower())[1]
            if ext in (".pdf", ".docx"):
                add(ext[1:], urllib.parse.urlunsplit((u.scheme, u.netloc, u.path, u.query, "")))
    for m in re.finditer(r"https?://[^\s\"'<>]+", htmlmod.unescape(html)):   # link Drive nằm trong chữ thường (không phải thẻ a)
        did = drive_id(m.group(0))
        if did:
            add("drive", f"https://drive.google.com/file/d/{did}/view")
    if not out:
        text = webfetch.extract(html, page_url)["text"]
        if len(re.findall(r"^\s*Câu\s*\d+", text, re.M | re.I)) >= 5:
            out.append(("html", page_url))
    return out


# ---------- đọc .docx ----------
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
M = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"


def _para(p):
    parts = []
    for e in p.iter():
        if e.tag in (W + "t", M + "t"):
            parts.append(e.text or "")
        elif e.tag in (W + "tab", W + "br", W + "cr"):
            parts.append(" ")
    return re.sub(r"[ \t]+", " ", "".join(parts)).strip()


def _blocks(el, lines):
    for ch in el:
        if ch.tag == W + "p":
            lines.append(_para(ch))
        elif ch.tag == W + "tbl":
            for tr in ch.iter(W + "tr"):
                cells = []
                for tc in tr.findall(W + "tc"):
                    sub = []
                    _blocks(tc, sub)
                    cells.append(" ".join(s for s in sub if s))
                lines.append(" | ".join(cells))
        else:
            _blocks(ch, lines)


def docx_text(data):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            info = z.getinfo("word/document.xml")
            if info.file_size > 60_000_000:
                raise ValueError("quá lớn")
            xml = z.read(info)
        if re.search(rb"<!(DOCTYPE|ENTITY)", xml[:4000], re.I):
            raise ValueError("không an toàn")
        root = ET.fromstring(xml)
        lines = []
        _blocks(root, lines)
    except (zipfile.BadZipFile, KeyError, ValueError, ET.ParseError, RuntimeError, OSError):
        raise FetchError("File Word không đọc được")
    out, blank = [], 0
    for ln in lines:
        if ln.strip(" |"):
            out.append(ln)
            blank = 0
        elif not blank and out:
            out.append("")
            blank = 1
    return "\n".join(out).strip()


MANUAL_MSG = "Web không cho máy tải file đề tự động (robots.txt) — mở bài, tải file về rồi thả vào đây"


def drive_dl_url(did):
    return f"https://drive.google.com/uc?export=download&id={did}"


def file_robots_ok(kind, file_url, get):
    """File đề có được máy tải tự động không (theo robots.txt của nơi thật sự phục vụ file)."""
    if kind == "drive":
        did = drive_id(file_url)
        return bool(did) and robots_allowed(drive_dl_url(did), get)
    return robots_allowed(file_url, get)


def _need_robots(url, budget):
    if not robots_allowed(url, budget.text):
        raise FetchError(MANUAL_MSG)


# ---------- tải file đề của một item ----------
def _drive_download(did, budget):
    url = drive_dl_url(did)
    _need_robots(url, budget)
    final, ctype, data = budget.raw(url, MAX_FILE, "*/*")
    if data[:4] == b"%PDF" or data[:2] == b"PK":
        return data
    text = data[:300_000].decode("utf-8", errors="replace")
    nxt = None
    m = re.search(r"<form[^>]+action=[\"']([^\"']+)[\"'][^>]*>(.*?)</form>", text, re.S | re.I)
    if m and ("download" in m.group(1) or "usercontent" in m.group(1)):
        params = {}
        for inp in re.finditer(r"<input[^>]+>", m.group(2), re.I):
            tag = inp.group(0)
            nm = re.search(r"name=[\"']([^\"']+)[\"']", tag)
            vl = re.search(r"value=[\"']([^\"']*)[\"']", tag)
            if nm:
                params[htmlmod.unescape(nm.group(1))] = htmlmod.unescape(vl.group(1)) if vl else ""
        base = urllib.parse.urljoin(final, htmlmod.unescape(m.group(1)))
        nxt = base + ("&" if "?" in base else "?") + urllib.parse.urlencode(params)
    else:
        m = re.search(r"href=[\"']([^\"']*(?:confirm=|uuid=)[^\"']*)[\"']", text, re.I)
        if m:
            nxt = urllib.parse.urljoin(final, htmlmod.unescape(m.group(1)))
    if not nxt:
        raise FetchError("Google Drive không cho tải file này (file riêng tư hoặc đã bị giới hạn lượt tải)")
    u = urllib.parse.urlsplit(nxt)
    if not (u.hostname or "").lower().endswith(("google.com", "googleusercontent.com")):
        raise FetchError("Google Drive trả về đường tải không hợp lệ")
    _need_robots(nxt, budget)
    _, _, data = budget.raw(nxt, MAX_FILE, "*/*")
    if data[:4] == b"%PDF" or data[:2] == b"PK":
        return data
    raise FetchError("Không tải được file từ Google Drive (không phải PDF/Word)")


def download(kind, file_url, page_url=""):
    """Trả (loại 'pdf'|'text', bytes, đuôi file). pdf: bytes PDF; text: văn bản UTF-8 (từ docx hoặc trang HTML)."""
    budget = Budget(6, 60)
    if kind == "html":
        _need_robots(file_url or page_url, budget)
        _, html = budget.text(file_url or page_url)
        text = webfetch.extract(html, file_url)["text"]
        if len(text) < 40:
            raise FetchError("Trang không có nội dung chữ đọc được")
        return "text", text.encode("utf-8"), ".txt"
    if kind == "drive":
        did = drive_id(file_url)
        if not did:
            raise FetchError("Link Google Drive không hợp lệ")
        data = _drive_download(did, budget)
        kind = "pdf" if data[:4] == b"%PDF" else "docx"
    else:
        _need_robots(file_url, budget)
        _, ctype, data = budget.raw(file_url, MAX_FILE, "application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,*/*;q=0.5")
        if kind == "pdf" and data[:4] != b"%PDF":
            raise FetchError("File tải về không phải PDF")
    if kind == "pdf":
        if data[:4] != b"%PDF":
            raise FetchError("File tải về không phải PDF")
        return "pdf", data, ".pdf"
    text = docx_text(data)
    if len(text) < 40:
        raise FetchError("File Word không có nội dung chữ đọc được")
    return "text", text.encode("utf-8"), ".txt"


# ---------- quét ----------
FILE_EXT = re.compile(r"\.(pdf|docx)$", re.I)


def _insert_item(con, owner_id, subject, grade, cat, title, purl, kind, furl, manual, now):
    st, err = ("manual", MANUAL_MSG) if manual else ("found", "")
    cur = con.execute(
        "INSERT OR IGNORE INTO crawl_items(owner_id,subject,grade,cat,title,page_url,file_url,kind,status,error,created_at,updated_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (owner_id, subject, grade, cat, title[:300], purl, furl, kind, st, err, now, now))
    con.commit()
    return cur.lastrowid if cur.rowcount else None


def add_post(con, owner_id, subject, grade, cat, purl, title, budget, note, now):
    """Đọc một bài đề (hoặc link file trực tiếp), ghi item cho từng file. Trả (mã item mới, số trang đã tải)."""
    path = urllib.parse.urlsplit(purl).path
    did = drive_id(purl)
    if did or FILE_EXT.search(path):   # link thẳng tới file đề
        kind = "drive" if did else FILE_EXT.search(path).group(1).lower()
        furl = f"https://drive.google.com/file/d/{did}/view" if did else purl
        t = title or urllib.parse.unquote(path.rsplit("/", 1)[-1]).rsplit(".", 1)[0].replace("-", " ")[:200] or "Đề"
        manual = not file_robots_ok(kind, furl, budget.text)
        if manual:
            note(f"{urllib.parse.urlsplit(furl).hostname}: {MANUAL_MSG}")
        iid = _insert_item(con, owner_id, subject, grade, cat, t, purl, kind, furl, manual, now)
        return ([iid] if iid else []), 0
    if not robots_allowed(purl, budget.text):
        note(f"robots.txt chặn, không tải: {purl}")
        return [], 0
    try:
        pfinal, html = budget.text(purl)
    except FetchError as e:
        note(f"Không tải được bài {purl}: {e}")
        return [], 0
    if not title:
        m = re.search(r"<title[^>]*>(.*?)</title>", html, re.S | re.I)
        title = htmlmod.unescape(re.sub(r"\s+", " ", m.group(1))).strip()[:200] if m else purl
    files = find_files(html, pfinal)
    if any(k == "pdf" for k, _ in files):   # bài đăng cả PDF lẫn Word: chỉ giữ PDF (đọc được công thức, hình)
        files = [(k, u) for k, u in files if k != "docx"]
    if not files:
        note(f"Bài không có file đề: {purl}")
    ids = []
    for j, (kind, furl) in enumerate(files):
        t = title if len(files) == 1 else f"{title} ({j + 1})"
        manual = kind != "html" and not file_robots_ok(kind, furl, budget.text)
        if manual:
            note(f"{urllib.parse.urlsplit(furl if kind != 'drive' else 'https://drive.google.com').hostname}: {MANUAL_MSG}")
        iid = _insert_item(con, owner_id, subject, grade, cat, t, purl, kind, furl, manual, now)
        if iid:
            ids.append(iid)
    return ids, 1


def add_links(con, owner_id, subject, grade, cat, urls, now):
    """Giáo viên tự dán link bài đề / link file. Trả (mã item mới, ghi chú)."""
    budget, notes, ids = Budget(), [], []

    def note(s):
        if len(notes) < 12 and s not in notes:
            notes.append(s)
    try:
        for u in urls:
            if con.execute("SELECT 1 FROM crawl_items WHERE owner_id=? AND page_url=? LIMIT 1", (owner_id, u)).fetchone():
                note(f"Đã có trong danh sách: {u}")
                continue
            got, _ = add_post(con, owner_id, subject, grade, cat, u, "", budget, note, now)
            ids += got
    except OutOfBudget:
        note("Hết ngân sách một lượt (25 request / 40 giây) — dán ít link hơn rồi thử lại")
    return ids, notes


def scan(con, owner_id, sources, subject, grade, cat, limit, now):
    """Quét các trang nguồn; ghi item mới (trạng thái found) và commit sau mỗi lần ghi. Trả (mã các item mới, số trang đã quét, ghi chú, còn nữa?)."""
    budget = Budget()
    notes, new, pages, more, ids, skipped = [], 0, 0, False, [], 0

    def note(s):
        if len(notes) < 12 and s not in notes:
            notes.append(s)
    try:
        for src in sources:
            if new >= limit:
                more = True
                break
            surl = src["url"]
            if not robots_allowed(surl, budget.text):
                note(f"robots.txt chặn trang nguồn: {surl}")
                continue
            try:
                final, page = budget.text(surl)
            except FetchError as e:
                note(f"Không tải được trang nguồn {surl}: {e}")
                continue
            pages += 1
            posts = find_posts(page, final, grade)
            if not posts:
                note(f"Không thấy bài đăng đề nào ở {surl}")
            for i, (purl, title) in enumerate(posts):
                if new >= limit:
                    more = True
                    break
                if not cat_match(cat, title, purl):
                    skipped += 1
                    continue
                if con.execute("SELECT 1 FROM crawl_items WHERE owner_id=? AND page_url=? LIMIT 1", (owner_id, purl)).fetchone():
                    continue
                got, fetched = add_post(con, owner_id, subject, grade, cat, purl, title, budget, note, now)
                pages += fetched
                new += len(got)
                ids += got
    except OutOfBudget:
        more = True
        note("Hết ngân sách một lượt quét (25 request / 40 giây) — bấm quét tiếp để lấy thêm")
    if skipped:
        note(f"Bỏ qua {skipped} bài không đúng loại “{cat_name(cat)}” (khác kỳ thi, đề HSG, đề cương...)")
    return ids, pages, notes, more
