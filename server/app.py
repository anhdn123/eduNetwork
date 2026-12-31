"""Learning by AI — server (Python thuần + SQLite, không cần cài thêm thư viện).

Chạy:  python -m server           (mặc định chỉ nghe ở 127.0.0.1)
Biến môi trường:
  LBAI_HOST=0.0.0.0   cho phép máy khác trong mạng LAN truy cập
  LBAI_PORT=5500      cổng ưu tiên (nếu bận / bị Windows chặn sẽ thử cổng khác)
  LBAI_DATA=...       thư mục dữ liệu (SQLite + file upload)
  LBAI_COOKIE_SECURE=1  bật cờ Secure cho cookie (khi chạy sau HTTPS)
"""
import base64
import gzip
import calendar
import datetime
import hashlib
import hmac
import http.server
import json
import math
import mimetypes
import os
import random
import re
import secrets
import signal
import sys
import threading
import time
import urllib.parse
import webbrowser

from . import ai, backup, crawl, db, grading, security, webfetch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")
COOKIE_SECURE = os.environ.get("LBAI_COOKIE_SECURE") == "1"
# Chạy sau proxy/CDN (Render, Caddy, nginx, Cloudflare...): lấy IP thật của người dùng từ X-Forwarded-For để khóa đăng nhập đúng người.
# Chỉ bật khi thật sự đứng sau proxy tin cậy; PROXY_HOPS = số lớp proxy (lấy địa chỉ thứ N tính từ bên phải, phần bên trái do người dùng tự khai nên không tin).
TRUST_PROXY = os.environ.get("LBAI_TRUST_PROXY") == "1"
PROXY_HOPS = max(1, int(os.environ.get("LBAI_PROXY_HOPS") or 1))
# Mã thiết lập: nếu đặt, trang “Thiết lập lần đầu” (tạo quản trị viên) bắt buộc nhập mã này → người lạ vào trước không chiếm được quyền admin
SETUP_CODE = os.environ.get("LBAI_SETUP_CODE") or ""
MAX_JSON = 3 * 1024 * 1024
MAX_UPLOAD = 25 * 1024 * 1024
GZIP_TYPES = {"application/json", "application/manifest+json", "application/javascript", "text/html", "text/css", "text/plain", "image/svg+xml", "text/javascript"}
STATIC_CACHE = {}   # đường dẫn → (mtime+kích thước, etag, nội dung, bản gzip)
FILE_EXT = {  # whitelist file upload; MIME do server quyết định, không tin client
    "pdf": "application/pdf", "doc": "application/msword",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "ppt": "application/vnd.ms-powerpoint", "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "xls": "application/vnd.ms-excel", "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp",
    "txt": "text/plain; charset=utf-8", "mp4": "video/mp4", "zip": "application/zip",
}
INLINE_MIME = ("image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf", "video/mp4")
STATIC_EXT = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8",
              ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json",
              ".gz": "application/gzip", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json"}   # .gz: dữ liệu ngôn ngữ OCR (vendor/tesseract/lang)
TEACHER_ROLES = ("admin", "teacher")
limiter = security.RateLimiter()
photo_limiter = security.RateLimiter(limit=60, window=600, lock=300)   # học sinh tải ảnh đề: tối đa 60 ảnh / 10 phút
web_limiter = security.RateLimiter(limit=40, window=600, lock=300)   # lấy đề từ web: tối đa 40 trang / 10 phút mỗi giáo viên
crawl_scan_limiter = security.RateLimiter(limit=6, window=600, lock=600)    # cào đề: tối đa 6 lượt quét / 10 phút mỗi người
crawl_file_limiter = security.RateLimiter(limit=60, window=600, lock=600)   # tải file đề: tối đa 60 file / 10 phút mỗi người


class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


class Raw:
    def __init__(self, status, headers, body):
        self.status, self.headers, self.body = status, headers, body


ROUTES = []


def route(method, pattern, roles=None):
    """roles=None: công khai · 'any': mọi người đã đăng nhập · tuple: chỉ các vai trò đó."""
    rx = re.compile("^" + pattern + "$")

    def deco(fn):
        ROUTES.append((method, rx, roles, fn))
        return fn
    return deco


class Ctx:
    def __init__(self, handler, con, user, body, query, params):
        self.h, self.con, self.user, self.body, self.query, self.p = handler, con, user, body, query, params


# ---------- tiện ích ----------
def need_str(body, key, maxlen=200, required=True):
    v = body.get(key)
    if v is None or v == "":
        if required:
            raise ApiError(400, f"Thiếu trường “{key}”")
        return ""
    if not isinstance(v, str):
        raise ApiError(400, f"Trường “{key}” không hợp lệ")
    v = v.strip()
    if len(v) > maxlen:
        raise ApiError(400, f"Trường “{key}” quá dài (tối đa {maxlen} ký tự)")
    if required and not v:
        raise ApiError(400, f"Thiếu trường “{key}”")
    return v


def need_int(body, key, lo=None, hi=None, default=None):
    v = body.get(key, default)
    if v is None:
        raise ApiError(400, f"Thiếu trường “{key}”")
    try:
        v = int(v)
    except (TypeError, ValueError):
        raise ApiError(400, f"Trường “{key}” phải là số")
    if (lo is not None and v < lo) or (hi is not None and v > hi):
        raise ApiError(400, f"Trường “{key}” ngoài phạm vi cho phép")
    return v


def audit(con, user_id, action, detail=""):
    con.execute("INSERT INTO audit(user_id,action,detail,at) VALUES(?,?,?,?)", (user_id, action, str(detail)[:500], db.now()))


def user_dict(con, u):
    cls = con.execute("SELECT name, grade FROM classes WHERE id=?", (u["class_id"],)).fetchone() if u["class_id"] else None
    return {"id": u["id"], "username": u["username"], "name": u["name"], "role": u["role"], "class_id": u["class_id"],
            "class_name": cls["name"] if cls else None, "class_grade": cls["grade"] if cls else "", "must_change": bool(u["must_change"]), "subject": u["subject"], "bio": u["bio"]}


def is_teacher(u):
    return u["role"] in TEACHER_ROLES


def get_class(con, user, cid):
    c = con.execute("SELECT * FROM classes WHERE id=?", (cid,)).fetchone()
    if not c or (user["role"] != "admin" and c["owner_id"] != user["id"]):
        raise ApiError(404, "Không tìm thấy lớp")
    return c


def get_student(con, user, sid):
    s = con.execute("SELECT * FROM users WHERE id=? AND role='student'", (sid,)).fetchone()
    if not s:
        raise ApiError(404, "Không tìm thấy học sinh")
    if user["role"] != "admin":
        owner = con.execute("SELECT owner_id FROM classes WHERE id=?", (s["class_id"],)).fetchone() if s["class_id"] else None
        if not ((owner and owner["owner_id"] == user["id"]) or s["created_by"] == user["id"]):
            raise ApiError(404, "Không tìm thấy học sinh")
    return s


def get_assignment(con, user, aid, teacher_side=True):
    a = con.execute("SELECT * FROM assignments WHERE id=?", (aid,)).fetchone()
    if not a or (teacher_side and user["role"] != "admin" and a["owner_id"] != user["id"]):
        raise ApiError(404, "Không tìm thấy bài được giao")
    return a


def unique_username(con, base):
    base = re.sub(r"[^a-z0-9._-]", "", base.lower())[:24] or "user"
    cand, n = base, 1
    while con.execute("SELECT 1 FROM users WHERE username=?", (cand,)).fetchone():
        n += 1
        cand = f"{base}{n}"
    return cand


def valid_username(u):
    return bool(re.fullmatch(r"[a-zA-Z0-9._-]{3,32}", u or ""))


def create_user(con, creator_id, name, role, username=None, password=None, class_id=None, must_change=True, subject=""):
    if username:
        if not valid_username(username):
            raise ApiError(400, "Tên đăng nhập 3–32 ký tự, chỉ gồm chữ, số, dấu . _ -")
        if con.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            raise ApiError(409, f"Tên đăng nhập “{username}” đã tồn tại")
    else:
        username = unique_username(con, security.slug_username(name))
    generated = not password
    pw = password or security.random_password()
    if not generated:
        prob = security.password_problem(pw)
        if prob:
            raise ApiError(400, prob)
    cur = con.execute("INSERT INTO users(username,name,role,pw,class_id,created_by,created_at,must_change,subject) VALUES(?,?,?,?,?,?,?,?,?)",
                      (username, name, role, security.hash_password(pw), class_id, creator_id, db.now(), 1 if must_change else 0, subject))
    return {"id": cur.lastrowid, "username": username, "name": name, "role": role, "class_id": class_id, "password": pw}


# ---------- xác thực ----------
@route("GET", "/api/status")
def r_status(c):
    n = c.con.execute("SELECT COUNT(*) n FROM users").fetchone()["n"]
    return {"needs_setup": n == 0, "needs_code": n == 0 and bool(SETUP_CODE)}


def client_ip(h) -> str:
    peer = h.client_address[0]
    if TRUST_PROXY:
        parts = [p.strip() for p in (h.headers.get("X-Forwarded-For") or "").split(",") if p.strip()]
        if len(parts) >= PROXY_HOPS:
            return parts[-PROXY_HOPS][:64]
    return peer


def start_session(c, user_id):
    c.con.execute("DELETE FROM sessions WHERE expires_at<?", (db.now(),))
    tok = security.new_token()
    c.con.execute("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)",
                  (security.token_hash(tok), user_id, db.now(), db.now() + security.SESSION_TTL))
    c.con.execute("UPDATE users SET last_login=? WHERE id=?", (db.now(), user_id))
    c.h.set_cookie = f"sid={tok}; HttpOnly; SameSite=Lax; Path=/; Max-Age={security.SESSION_TTL}" + ("; Secure" if COOKIE_SECURE else "")


@route("POST", "/api/setup")
def r_setup(c):
    if c.con.execute("SELECT COUNT(*) n FROM users").fetchone()["n"]:
        raise ApiError(403, "Hệ thống đã được thiết lập")
    if SETUP_CODE:
        key = ("setup", client_ip(c.h))
        wait = limiter.blocked(key)
        if wait:
            raise ApiError(429, f"Nhập sai mã thiết lập quá nhiều lần. Thử lại sau {wait} giây.")
        if not hmac.compare_digest(str(c.body.get("code") or "").encode(), SETUP_CODE.encode()):
            limiter.fail(key)
            raise ApiError(403, "Mã thiết lập không đúng")
        limiter.ok(key)
    name, username = need_str(c.body, "name", 80), need_str(c.body, "username", 32)
    pw = c.body.get("password") or ""
    u = create_user(c.con, None, name, "admin", username, pw, must_change=False)
    audit(c.con, u["id"], "setup", username)
    start_session(c, u["id"])
    return {"ok": True}


@route("POST", "/api/login")
def r_login(c):
    username = need_str(c.body, "username", 64).lower()
    pw = c.body.get("password") or ""
    key = (client_ip(c.h), username)
    wait = limiter.blocked(key)
    if wait:
        raise ApiError(429, f"Đăng nhập sai quá nhiều lần. Thử lại sau {wait} giây.")
    u = c.con.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    if not u or not u["active"] or not security.verify_password(pw, u["pw"]):
        limiter.fail(key)
        audit(c.con, u["id"] if u else None, "login_fail", username)
        raise ApiError(401, "Sai tên đăng nhập hoặc mật khẩu")
    limiter.ok(key)
    start_session(c, u["id"])
    audit(c.con, u["id"], "login", "")
    return {"user": user_dict(c.con, u)}


@route("POST", "/api/logout", "any")
def r_logout(c):
    c.con.execute("DELETE FROM sessions WHERE token_hash=?", (security.token_hash(c.h.session_token),))
    c.h.set_cookie = "sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
    return {"ok": True}


@route("GET", "/api/me", "any")
def r_me(c):
    return {"user": user_dict(c.con, c.user)}


@route("POST", "/api/password", "any")
def r_password(c):
    old, new = c.body.get("old") or "", c.body.get("new") or ""
    if not security.verify_password(old, c.user["pw"]):
        raise ApiError(400, "Mật khẩu hiện tại không đúng")
    prob = security.password_problem(new)
    if prob:
        raise ApiError(400, prob)
    if new == old:
        raise ApiError(400, "Mật khẩu mới phải khác mật khẩu cũ")
    c.con.execute("UPDATE users SET pw=?, must_change=0 WHERE id=?", (security.hash_password(new), c.user["id"]))
    c.con.execute("DELETE FROM sessions WHERE user_id=? AND token_hash<>?", (c.user["id"], security.token_hash(c.h.session_token)))
    audit(c.con, c.user["id"], "password_change", "")
    return {"ok": True}


@route("PATCH", "/api/profile", "any")
def r_profile(c):
    name = need_str(c.body, "name", 80)
    c.con.execute("UPDATE users SET name=?, bio=?, subject=? WHERE id=?",
                  (name, need_str(c.body, "bio", 600, False), need_str(c.body, "subject", 60, False), c.user["id"]))
    return {"ok": True}


# ---------- đồng hồ đếm ngược đến các kỳ thi (cài đặt chung của trang) ----------
# Mỗi đồng hồ gắn với một khối: học sinh chỉ thấy đồng hồ của khối lớp mình, phụ huynh thấy theo khối của con;
# giáo viên / quản trị thấy tất cả. Lưu từng đồng hồ ở site_settings key "countdown:<id>" (ts10 đọc cả key cũ "exam_countdown").
COUNTDOWNS = [
    {"id": "ts10", "date": "2027-06-01", "title": "Kỳ thi vào lớp 10", "grade": "9", "show": True},
    {"id": "thpt", "date": "2027-06-11", "title": "Kỳ thi tốt nghiệp THPT quốc gia", "grade": "12", "show": True},
]
COUNTDOWN_LEGACY = {"ts10": "exam_countdown"}


def countdown_list(con):
    out = []
    for base in COUNTDOWNS:
        it = dict(base)
        keys = [f"countdown:{it['id']}"] + ([COUNTDOWN_LEGACY[it["id"]]] if it["id"] in COUNTDOWN_LEGACY else [])
        for k in keys:
            row = con.execute("SELECT value FROM site_settings WHERE key=?", (k,)).fetchone()
            if not row:
                continue
            try:
                v = json.loads(row["value"])
                if isinstance(v, dict):
                    it.update({f: v[f] for f in ("date", "title", "show") if f in v})
            except ValueError:
                pass
            break
        out.append(it)
    return out


def _grade_no(g) -> str:
    m = re.search(r"\d+", str(g or ""))
    return str(int(m.group())) if m else ""


def viewer_grades(con, user):
    """Khối lớp người xem quan tâm: None = xem tất cả (giáo viên, quản trị, hoặc chưa rõ khối)."""
    if user["role"] == "student":
        rows = con.execute("SELECT grade FROM classes WHERE id=?", (user["class_id"],)).fetchall() if user["class_id"] else []
    elif user["role"] == "parent":
        rows = con.execute("SELECT c.grade FROM parent_links p JOIN users u ON u.id=p.student_id JOIN classes c ON c.id=u.class_id WHERE p.parent_id=?", (user["id"],)).fetchall()
    else:
        return None
    gs = {_grade_no(r["grade"]) for r in rows} - {""}
    return gs or None


@route("GET", "/api/site/countdown", "any")
def r_countdown_get(c):
    gs = viewer_grades(c.con, c.user)
    items = [it for it in countdown_list(c.con) if gs is None or it["grade"] in gs]
    return {"items": items, "can_edit": c.user["role"] == "admin"}


@route("PUT", "/api/site/countdown", ("admin",))
def r_countdown_put(c):
    cid = c.body.get("id", "ts10")
    if cid not in {x["id"] for x in COUNTDOWNS}:
        raise ApiError(400, "Không có đồng hồ đếm ngược này")
    ds = c.body.get("date")
    if not isinstance(ds, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", ds):
        raise ApiError(400, "Ngày thi phải có dạng YYYY-MM-DD")
    try:
        d = datetime.date.fromisoformat(ds)
    except ValueError:
        raise ApiError(400, "Ngày thi không hợp lệ")
    if not 2024 <= d.year <= 2100:
        raise ApiError(400, "Năm của ngày thi phải từ 2024 đến 2100")
    title = need_str(c.body, "title", 80)
    show = c.body.get("show")
    if not isinstance(show, bool):
        raise ApiError(400, "Trường “show” phải là true hoặc false")
    val = {"date": ds, "title": title, "show": show}
    c.con.execute("INSERT INTO site_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                  (f"countdown:{cid}", json.dumps(val, ensure_ascii=False), db.now()))
    audit(c.con, c.user["id"], "countdown_set", f"{cid} | {ds} | {title} | {'hiện' if show else 'ẩn'}")
    item = next(x for x in countdown_list(c.con) if x["id"] == cid)
    return {"item": item, "can_edit": True}


# ---------- quản lý tài khoản ----------
@route("GET", "/api/teachers", ("admin",))
def r_teachers(c):
    rows = c.con.execute("SELECT id,username,name,active,last_login,created_at FROM users WHERE role='teacher' ORDER BY name").fetchall()
    return {"teachers": [dict(r) for r in rows]}


@route("POST", "/api/teachers", ("admin",))
def r_teacher_new(c):
    u = create_user(c.con, c.user["id"], need_str(c.body, "name", 80), "teacher", need_str(c.body, "username", 32, False) or None,
                    c.body.get("password") or None, subject=need_str(c.body, "subject", 60, False))
    audit(c.con, c.user["id"], "create_teacher", u["username"])
    return {"account": u}


@route("GET", "/api/backup/status", ("admin",))
def r_backup_status(c):
    return backup.status()


@route("POST", "/api/backup/run", ("admin",))
def r_backup_run(c):
    r = backup.run_backup(force=True)
    audit(c.con, c.user["id"], "backup", "ok" if r.get("ok") else "lỗi")
    if not r.get("ok"):
        raise ApiError(502, r.get("error") or "Sao lưu không thành công")
    return r


@route("POST", r"/api/users/(\d+)/reset-password", ("admin", "teacher"))
def r_reset_pw(c):
    uid = int(c.p[0])
    t = c.con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    if not t or t["role"] == "admin":
        raise ApiError(404, "Không tìm thấy tài khoản")
    if c.user["role"] != "admin":
        if t["role"] == "student":
            get_student(c.con, c.user, uid)
        elif t["role"] == "parent" and t["created_by"] == c.user["id"]:
            pass
        else:
            raise ApiError(403, "Bạn không có quyền đặt lại mật khẩu tài khoản này")
    pw = security.random_password()
    c.con.execute("UPDATE users SET pw=?, must_change=1 WHERE id=?", (security.hash_password(pw), uid))
    c.con.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
    audit(c.con, c.user["id"], "reset_password", t["username"])
    return {"account": {"id": uid, "username": t["username"], "name": t["name"], "password": pw}}


@route("POST", r"/api/users/(\d+)/active", ("admin", "teacher"))
def r_user_active(c):
    uid = int(c.p[0])
    t = c.con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    if not t or t["role"] == "admin" or t["id"] == c.user["id"]:
        raise ApiError(404, "Không tìm thấy tài khoản")
    if c.user["role"] != "admin":
        if t["role"] == "student":
            get_student(c.con, c.user, uid)
        elif not (t["role"] == "parent" and t["created_by"] == c.user["id"]):
            raise ApiError(403, "Bạn không có quyền với tài khoản này")
    active = 1 if c.body.get("active") else 0
    c.con.execute("UPDATE users SET active=? WHERE id=?", (active, uid))
    if not active:
        c.con.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
    audit(c.con, c.user["id"], "set_active", f"{t['username']}={active}")
    return {"ok": True}


# ---------- lớp học & học sinh ----------
@route("GET", "/api/classes", TEACHER_ROLES)
def r_classes(c):
    q = "SELECT c.*, (SELECT COUNT(*) FROM users u WHERE u.class_id=c.id AND u.role='student' AND u.active=1) n FROM classes c"
    rows = c.con.execute(q + ("" if c.user["role"] == "admin" else " WHERE c.owner_id=?") + " ORDER BY c.name",
                         () if c.user["role"] == "admin" else (c.user["id"],)).fetchall()
    return {"classes": [{"id": r["id"], "name": r["name"], "grade": r["grade"], "students": r["n"]} for r in rows]}


@route("POST", "/api/classes", TEACHER_ROLES)
def r_class_new(c):
    cur = c.con.execute("INSERT INTO classes(name,grade,owner_id,created_at) VALUES(?,?,?,?)",
                        (need_str(c.body, "name", 60), need_str(c.body, "grade", 4, False), c.user["id"], db.now()))
    return {"id": cur.lastrowid}


@route("PATCH", r"/api/classes/(\d+)", TEACHER_ROLES)
def r_class_edit(c):
    get_class(c.con, c.user, int(c.p[0]))
    c.con.execute("UPDATE classes SET name=?, grade=? WHERE id=?", (need_str(c.body, "name", 60), need_str(c.body, "grade", 4, False), int(c.p[0])))
    return {"ok": True}


@route("DELETE", r"/api/classes/(\d+)", TEACHER_ROLES)
def r_class_del(c):
    cid = int(c.p[0])
    get_class(c.con, c.user, cid)
    if c.con.execute("SELECT 1 FROM users WHERE class_id=? AND active=1", (cid,)).fetchone():
        raise ApiError(409, "Lớp còn học sinh — hãy chuyển hoặc vô hiệu hóa học sinh trước")
    if c.con.execute("SELECT 1 FROM assignments WHERE class_id=?", (cid,)).fetchone():
        raise ApiError(409, "Lớp đã được giao bài, không thể xóa")
    c.con.execute("DELETE FROM classes WHERE id=?", (cid,))
    return {"ok": True}


def student_row(r, con=None):
    d = {"id": r["id"], "username": r["username"], "name": r["name"], "class_id": r["class_id"], "active": bool(r["active"]),
         "must_change": bool(r["must_change"]), "last_login": r["last_login"]}
    if con is not None:
        d["practice"] = practice_stats(con, r["id"])
    return d


@route("GET", "/api/students", TEACHER_ROLES)
def r_students(c):
    cid = c.query.get("class_id")
    sql = "SELECT u.* FROM users u JOIN classes k ON k.id=u.class_id WHERE u.role='student'"
    args = []
    if c.user["role"] != "admin":
        sql += " AND k.owner_id=?"
        args.append(c.user["id"])
    if cid:
        sql += " AND u.class_id=?"
        args.append(int(cid))
    rows = c.con.execute(sql + " ORDER BY u.name", args).fetchall()
    return {"students": [student_row(r, c.con) for r in rows]}


@route("POST", "/api/students", TEACHER_ROLES)
def r_student_new(c):
    cid = need_int(c.body, "class_id")
    get_class(c.con, c.user, cid)
    a = create_user(c.con, c.user["id"], need_str(c.body, "name", 80), "student", need_str(c.body, "username", 32, False) or None,
                    c.body.get("password") or None, class_id=cid, must_change=True)
    audit(c.con, c.user["id"], "create_student", a["username"])
    return {"account": a}


@route("POST", "/api/students/bulk", TEACHER_ROLES)
def r_student_bulk(c):
    cid = need_int(c.body, "class_id")
    get_class(c.con, c.user, cid)
    rows = c.body.get("rows")
    if not isinstance(rows, list) or not rows or len(rows) > 200:
        raise ApiError(400, "Cần danh sách 1–200 học sinh")
    out, errors = [], []
    for i, row in enumerate(rows):
        try:
            name = need_str(row if isinstance(row, dict) else {"name": row}, "name", 80)
            username = row.get("username") if isinstance(row, dict) else None
            out.append(create_user(c.con, c.user["id"], name, "student", username or None, None, class_id=cid, must_change=True))
        except ApiError as e:
            errors.append({"row": i + 1, "error": e.msg})
    audit(c.con, c.user["id"], "bulk_students", f"{len(out)} ok / {len(errors)} lỗi")
    return {"accounts": out, "errors": errors}


@route("PATCH", r"/api/students/(\d+)", TEACHER_ROLES)
def r_student_edit(c):
    s = get_student(c.con, c.user, int(c.p[0]))
    cid = need_int(c.body, "class_id")
    get_class(c.con, c.user, cid)
    c.con.execute("UPDATE users SET name=?, class_id=? WHERE id=?", (need_str(c.body, "name", 80), cid, s["id"]))
    return {"ok": True}


@route("GET", "/api/parents", TEACHER_ROLES)
def r_parents(c):
    sql = ("SELECT p.id,p.username,p.name,p.active,s.id sid,s.name sname FROM users p JOIN parent_links l ON l.parent_id=p.id "
           "JOIN users s ON s.id=l.student_id LEFT JOIN classes k ON k.id=s.class_id WHERE p.role='parent'")
    args = []
    if c.user["role"] != "admin":
        sql += " AND (k.owner_id=? OR p.created_by=?)"
        args = [c.user["id"], c.user["id"]]
    return {"parents": [dict(r) for r in c.con.execute(sql + " ORDER BY p.name", args).fetchall()]}


@route("POST", "/api/parents", TEACHER_ROLES)
def r_parent_new(c):
    s = get_student(c.con, c.user, need_int(c.body, "student_id"))
    a = create_user(c.con, c.user["id"], need_str(c.body, "name", 80), "parent", need_str(c.body, "username", 32, False) or None,
                    c.body.get("password") or None, must_change=True)
    c.con.execute("INSERT INTO parent_links(parent_id,student_id) VALUES(?,?)", (a["id"], s["id"]))
    audit(c.con, c.user["id"], "create_parent", a["username"])
    return {"account": a}


def get_parent(con, user, pid):
    p = con.execute("SELECT * FROM users WHERE id=? AND role='parent'", (pid,)).fetchone()
    if not p or (user["role"] != "admin" and p["created_by"] != user["id"]):
        raise ApiError(404, "Không tìm thấy phụ huynh")
    return p


@route("POST", r"/api/parents/(\d+)/link", TEACHER_ROLES)
def r_parent_link(c):
    """Liên kết tài khoản phụ huynh có sẵn với thêm một học sinh (phụ huynh có nhiều con)."""
    p = get_parent(c.con, c.user, int(c.p[0]))
    s = get_student(c.con, c.user, need_int(c.body, "student_id"))
    c.con.execute("INSERT OR IGNORE INTO parent_links(parent_id,student_id) VALUES(?,?)", (p["id"], s["id"]))
    audit(c.con, c.user["id"], "link_parent", f"{p['username']} → {s['username']}")
    return {"ok": True}


@route("POST", r"/api/parents/(\d+)/unlink", TEACHER_ROLES)
def r_parent_unlink(c):
    p = get_parent(c.con, c.user, int(c.p[0]))
    sid = need_int(c.body, "student_id")
    if c.con.execute("SELECT COUNT(*) n FROM parent_links WHERE parent_id=?", (p["id"],)).fetchone()["n"] <= 1:
        raise ApiError(409, "Phụ huynh phải còn liên kết với ít nhất một học sinh — hãy vô hiệu hóa tài khoản nếu không dùng nữa")
    c.con.execute("DELETE FROM parent_links WHERE parent_id=? AND student_id=?", (p["id"], sid))
    audit(c.con, c.user["id"], "unlink_parent", f"{p['username']} ✕ {sid}")
    return {"ok": True}


# ---------- ngân hàng câu hỏi (mỗi giáo viên một kho riêng) ----------
@route("GET", "/api/bank", TEACHER_ROLES)
def r_bank(c):
    rows = c.con.execute("SELECT data FROM bank WHERE owner_id=? ORDER BY seq", (c.user["id"],)).fetchall()
    return {"questions": [json.loads(r["data"]) for r in rows]}


_TAG_OK = re.compile(r"^<(/?)(br|b|i|u|sub|sup|strong|em)\s*/?>$", re.I)


def clean_html(s):
    """Chỉ cho phép vài thẻ định dạng an toàn (không thuộc tính); mọi thứ khác bị escape."""
    if not isinstance(s, str):
        return ""
    out = []
    for part in re.split(r"(<[^<>]*>)", s):
        if part.startswith("<") and part.endswith(">") and (_TAG_OK.match(part) or part in ('<span class="sys">', "</span>")):
            out.append(part)
        else:
            out.append(part.replace("<", "&lt;").replace(">", "&gt;"))
    return "".join(out)


def valid_img_id(v):
    return isinstance(v, str) and bool(re.fullmatch(r"[a-f0-9]{16,40}", v))


def check_points(q):
    """Kiểm tra thang điểm (pts) và các ý tự luận (parts) của câu hỏi; bỏ trường rỗng và khóa lạ."""
    def num(v, lo_ok):
        return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and (0 < v or (lo_ok and v == 0)) and v <= 100
    if q.get("pts") is None:
        q.pop("pts", None)
    elif not num(q["pts"], False):
        raise ApiError(400, "Câu hỏi không hợp lệ (điểm của câu phải lớn hơn 0, tối đa 100)")
    parts = q.get("parts")
    if parts is None:
        q.pop("parts", None)
        return
    if not isinstance(parts, list) or len(parts) > 30:
        raise ApiError(400, "Câu hỏi không hợp lệ (tối đa 30 ý)")
    out, seen = [], set()
    for p in parts:
        k = p.get("k", "") if isinstance(p, dict) else None
        ans = p.get("ans") if isinstance(p, dict) else None
        if not isinstance(k, str) or len(k) > 12 or k in seen or (ans is not None and (not isinstance(ans, str) or len(ans) > 60)):
            raise ApiError(400, "Câu hỏi không hợp lệ (nhãn hoặc đáp số của ý)")
        seen.add(k)
        item = {"k": k}
        if ans and ans.strip():
            item["ans"] = ans.strip()
        if p.get("pts") is not None:
            if not num(p["pts"], True):
                raise ApiError(400, "Câu hỏi không hợp lệ (điểm của ý)")
            item["pts"] = p["pts"]
        out.append(item)
    q["parts"] = out


def clean_question(q):
    if not isinstance(q, dict) or not isinstance(q.get("id"), str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", q["id"]):
        raise ApiError(400, "Câu hỏi không hợp lệ (id)")
    if q.get("t") not in ("mcq", "tf", "short", "essay") or not isinstance(q.get("q"), str):
        raise ApiError(400, "Câu hỏi không hợp lệ (dạng câu / nội dung)")
    for k in ("img", "solImg"):
        if q.get(k) is not None and not valid_img_id(q[k]):
            raise ApiError(400, "Câu hỏi không hợp lệ (ảnh)")
    check_points(q)
    q["q"] = clean_html(q["q"])
    if "sol" in q:
        q["sol"] = clean_html(q["sol"])
    s = json.dumps(q, ensure_ascii=False)
    if len(s) > 120_000:
        raise ApiError(400, "Câu hỏi quá lớn")
    return s


def drop_image_if_unused(con, img):
    """Chỉ xóa ảnh khi không còn câu hỏi trong ngân hàng nào và không có đề đã giao nào dùng."""
    used = con.execute("SELECT 1 FROM bank WHERE data LIKE ? LIMIT 1", (f'%"{img}"%',)).fetchone() or \
        con.execute("SELECT 1 FROM exams WHERE variations LIKE ? LIMIT 1", (f'%"{img}"%',)).fetchone() or \
        con.execute("SELECT 1 FROM photo_exams WHERE pages LIKE ? OR qimgs LIKE ? LIMIT 1", (f'%"{img}"%', f'%"{img}"%')).fetchone() or \
        con.execute("SELECT 1 FROM practice WHERE questions LIKE ? OR answers LIKE ? LIMIT 1", (f'%"{img}"%', f'%"{img}"%')).fetchone() or \
        con.execute("SELECT 1 FROM submissions WHERE answers LIKE ? LIMIT 1", (f'%"{img}"%',)).fetchone()
    if not used:
        con.execute("DELETE FROM images WHERE id=?", (img,))


@route("POST", "/api/bank/sync", TEACHER_ROLES)
def r_bank_sync(c):
    up, de = c.body.get("upsert") or [], c.body.get("delete") or []
    if not isinstance(up, list) or not isinstance(de, list) or len(up) > 3000 or len(de) > 3000:
        raise ApiError(400, "Dữ liệu đồng bộ không hợp lệ")
    seq = (c.con.execute("SELECT COALESCE(MAX(seq),0) m FROM bank WHERE owner_id=?", (c.user["id"],)).fetchone()["m"]) + 1
    for q in up:
        s = clean_question(q)
        ex = c.con.execute("SELECT seq FROM bank WHERE owner_id=? AND id=?", (c.user["id"], q["id"])).fetchone()
        vals = (str(q.get("subject") or "")[:60], str(q.get("grade") or "")[:4], str(q.get("topic") or "")[:200], q["t"], str(q.get("src") or "")[:200], s, db.now())
        if ex:
            c.con.execute("UPDATE bank SET subject=?,grade=?,topic=?,t=?,src=?,data=?,updated_at=? WHERE owner_id=? AND id=?", vals + (c.user["id"], q["id"]))
        else:
            c.con.execute("INSERT INTO bank(subject,grade,topic,t,src,data,updated_at,owner_id,id,seq) VALUES(?,?,?,?,?,?,?,?,?,?)", vals + (c.user["id"], q["id"], seq))
            seq += 1
    for qid in de:
        if isinstance(qid, str):
            row = c.con.execute("SELECT data FROM bank WHERE owner_id=? AND id=?", (c.user["id"], qid)).fetchone()
            if row:
                old = json.loads(row["data"])
                c.con.execute("DELETE FROM bank WHERE owner_id=? AND id=?", (c.user["id"], qid))
                for k in ("img", "solImg"):
                    if valid_img_id(old.get(k)):
                        drop_image_if_unused(c.con, old[k])
    return {"ok": True}


@route("POST", "/api/img", TEACHER_ROLES)
def r_img_up(c):
    data = c.body.get("data") or ""
    m = re.fullmatch(r"data:(image/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)", data)
    if not m:
        raise ApiError(400, "Ảnh không hợp lệ (chỉ nhận JPEG/PNG)")
    raw = base64.b64decode(m.group(2))
    if len(raw) > 3 * 1024 * 1024:
        raise ApiError(400, "Ảnh quá lớn (tối đa 3 MB)")
    iid = secrets.token_hex(12)
    c.con.execute("INSERT INTO images(id,owner_id,mime,data,created_at) VALUES(?,?,?,?,?)", (iid, c.user["id"], m.group(1), raw, db.now()))
    return {"id": iid}


@route("GET", "/api/ai/status", TEACHER_ROLES)
def r_ai_status(c):
    return ai.status()


@route("POST", "/api/ai/solve", TEACHER_ROLES)
def r_ai_solve(c):
    """Nhờ AI giải 1–4 câu hỏi (ảnh đã lưu trên máy chủ hoặc văn bản) và trả đáp án kèm mức tin cậy; không tự ghi vào ngân hàng — giáo viên xem lại rồi lưu."""
    raw = c.body.get("items")
    if not isinstance(raw, list) or not 1 <= len(raw) <= ai.MAX_ITEMS:
        raise ApiError(400, f"Mỗi lần gửi từ 1 đến {ai.MAX_ITEMS} câu")
    items = []
    for it in raw:
        if not isinstance(it, dict) or not isinstance(it.get("id"), str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", it["id"]) or it.get("t") not in ("mcq", "tf", "short"):
            raise ApiError(400, "Câu hỏi gửi lên không hợp lệ")
        item = {"id": it["id"], "kind": it["t"], "image": None, "text": None}
        if it.get("img") is not None:
            if not valid_img_id(it["img"]):
                raise ApiError(400, "Ảnh câu hỏi không hợp lệ")
            row = c.con.execute("SELECT owner_id, mime, data FROM images WHERE id=?", (it["img"],)).fetchone()
            if not row or (row["owner_id"] != c.user["id"] and c.user["role"] != "admin"):
                raise ApiError(404, "Không tìm thấy ảnh câu hỏi (hãy lưu ngân hàng rồi thử lại)")
            item["image"] = (row["mime"], bytes(row["data"]))
        elif isinstance(it.get("text"), str) and it["text"].strip():
            item["text"] = it["text"]
        else:
            raise ApiError(400, "Câu hỏi cần có ảnh hoặc nội dung chữ")
        items.append(item)
    try:
        res = ai.solve(c.user["id"], items)
    except ai.AiError as e:
        raise ApiError(e.status, e.msg)
    audit(c.con, c.user["id"], "ai_solve", f"{len(items)} câu")
    return {"results": res, "model": ai.model(), "provider": ai.provider()}


@route("DELETE", r"/api/img/([a-f0-9]{16,40})", TEACHER_ROLES)
def r_img_del(c):
    r = c.con.execute("SELECT owner_id FROM images WHERE id=?", (c.p[0],)).fetchone()
    if r and (r["owner_id"] == c.user["id"] or c.user["role"] == "admin"):
        drop_image_if_unused(c.con, c.p[0])
    return {"ok": True}


@route("GET", r"/api/img/([a-f0-9]{16,40})", "any")
def r_img_get(c):
    r = c.con.execute("SELECT mime,data FROM images WHERE id=?", (c.p[0],)).fetchone()
    if not r:
        raise ApiError(404, "Không có ảnh")
    return Raw(200, {"Content-Type": r["mime"], "Cache-Control": "private, max-age=31536000, immutable"}, bytes(r["data"]))   # mã ảnh không bao giờ đổi nội dung → trình duyệt giữ lâu, đỡ tải lại


# ---------- đề & giao bài ----------
def check_variations(vs):
    if not isinstance(vs, list) or not 1 <= len(vs) <= 100:
        raise ApiError(400, "Đề cần 1–100 mã đề")
    out = []
    for i, v in enumerate(vs):
        qs = v.get("questions") if isinstance(v, dict) else None
        if not isinstance(qs, list) or not 1 <= len(qs) <= 200:
            raise ApiError(400, "Mỗi mã đề cần 1–200 câu")
        for q in qs:
            if not isinstance(q, dict) or q.get("t") not in ("mcq", "tf", "short", "essay") or not isinstance(q.get("q", ""), str):
                raise ApiError(400, "Có câu hỏi không hợp lệ trong đề")
            q["q"] = clean_html(q["q"])
            if "sol" in q:
                q["sol"] = clean_html(q["sol"])
            if any(q.get(k) is not None and not valid_img_id(q[k]) for k in ("img", "solImg")):
                raise ApiError(400, "Có câu hỏi không hợp lệ trong đề (ảnh)")
            check_points(q)
        item = {"code": str(v.get("code") or f"Mã đề {101 + i}")[:30], "name": str(v.get("name") or f"Đề số {i + 1}")[:60],
                "desc": str(v.get("desc") or "")[:120], "questions": qs}
        if v.get("pages") is not None:   # đề từ ảnh: các trang ảnh của đề
            pg = v["pages"]
            if not isinstance(pg, list) or len(pg) > 30 or not all(valid_img_id(x) for x in pg):
                raise ApiError(400, "Danh sách trang ảnh của đề không hợp lệ")
            item["pages"] = list(pg)
        out.append(item)
    return out


def var_pages(v) -> list:
    """Các trang ảnh của một mã đề (đề từ ảnh); đề thường trả về danh sách rỗng."""
    pg = v.get("pages") if isinstance(v, dict) else None
    return pg if isinstance(pg, list) else []


def student_avg10(con, sid):
    """Điểm trung bình (thang 10) của học sinh trên mọi bài đã nộp và bài tự luyện tập; None nếu chưa có điểm."""
    vals = []
    for tbl in ("submissions", "practice"):
        for r in con.execute(f"SELECT score, max_score FROM {tbl} WHERE student_id=? AND submitted_at IS NOT NULL AND max_score>0", (sid,)).fetchall():
            vals.append(r["score"] / r["max_score"] * 10)
    return sum(vals) / len(vals) if vals else None


def adaptive_variation(con, sid, n):
    """Xếp học sinh vào mức đề: điểm TB < 5 → mức 0 (củng cố), < 8 → mức 1 (tiêu chuẩn), còn lại → mức 2 (nâng cao).
    Chưa có điểm → mức tiêu chuẩn. Mã đề được xếp từ dễ đến khó."""
    avg = student_avg10(con, sid)
    tier = 1 if avg is None else (0 if avg < 5 else (1 if avg < 8 else 2))
    return min(tier, n - 1)


def balanced_random(n_students, n_vars):
    """Chia ngẫu nhiên nhưng đều: số học sinh mỗi mã đề chênh nhau tối đa 1."""
    lst = [i % n_vars for i in range(n_students)]
    random.shuffle(lst)
    return lst


def parse_var_choice(v, n_vars):
    """Lựa chọn mã đề cho một học sinh: số thứ tự mã đề · 'free' (học sinh tự chọn) · 'none'/None (không giao)."""
    if v is None or v == "none":
        return "none"
    if v == "free":
        return None
    if isinstance(v, bool) or not isinstance(v, int) or not 0 <= v < n_vars:
        raise ApiError(400, "Mã đề chỉ định không hợp lệ")
    return v


def show_result_value(v):
    """0: không cho xem đáp án · 1: xem ngay sau khi nộp · 2: xem sau khi hết hạn nộp hoặc giáo viên đóng bài."""
    if v is True or v is None:
        return 1
    if v is False:
        return 0
    if isinstance(v, int) and v in (0, 1, 2):
        return v
    raise ApiError(400, "Chế độ xem đáp án không hợp lệ")


def can_reveal(a, now=None):
    """Học sinh đã được xem đáp án và lời giải của bài này chưa."""
    s = a["show_result"]
    if s == 1:
        return True
    if s == 2:
        now = now or db.now()
        return bool(a["closed"]) or bool(a["due_at"] and now > a["due_at"])
    return False


def reveal_note(a):
    if a["show_result"] == 2:
        return "Đáp án và lời giải sẽ hiện sau khi hết hạn nộp bài" + ("" if a["due_at"] else " (khi giáo viên đóng bài)") + "."
    return "Giáo viên không cho xem đáp án chi tiết của bài này."


@route("POST", "/api/assignments", TEACHER_ROLES)
def r_assign_new(c):
    b = c.body
    cls = get_class(c.con, c.user, need_int(b, "class_id"))
    ex = b.get("exam") or {}
    vs = check_variations(ex.get("variations"))
    mode = b.get("dist_mode") if b.get("dist_mode") in ("alt", "random", "free", "adaptive", "manual") else "alt"
    if len(vs) == 1 and mode != "manual":
        mode = "alt"
    students = c.con.execute("SELECT id FROM users WHERE class_id=? AND role='student' AND active=1 ORDER BY name", (cls["id"],)).fetchall()
    if not students:
        raise ApiError(400, "Lớp chưa có học sinh — hãy tạo tài khoản học sinh trước")
    plan = None   # [(student_id, mã đề | None = tự chọn)] khi giáo viên chỉ định từng học sinh
    if mode == "manual":
        vm = b.get("variation_map")
        if not isinstance(vm, dict):
            raise ApiError(400, "Thiếu bảng chỉ định mã đề cho từng học sinh")
        plan = []
        for s in students:
            v = parse_var_choice(vm.get(str(s["id"])), len(vs))
            if v != "none":
                plan.append((s["id"], v))
        if not plan:
            raise ApiError(400, "Chưa chọn học sinh nào để giao bài")
    show = show_result_value(b.get("show_result", True))
    title = need_str(b, "title", 150)
    ecur = c.con.execute("INSERT INTO exams(owner_id,title,subject,grade,topic,variations,created_at) VALUES(?,?,?,?,?,?,?)",
                         (c.user["id"], title, str(ex.get("subject") or "")[:60], str(ex.get("grade") or "")[:4], str(ex.get("topic") or "")[:200],
                          json.dumps(vs, ensure_ascii=False), db.now()))
    due = b.get("due_at")
    due = int(due) if isinstance(due, (int, float)) and due > 0 else None
    acur = c.con.execute("INSERT INTO assignments(exam_id,owner_id,class_id,title,dist_mode,due_at,duration_min,max_attempts,show_result,count_bonus,count_penalty,proctor,proctor_max,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                         (ecur.lastrowid, c.user["id"], cls["id"], title, mode, due, need_int(b, "duration_min", 0, 300, 0),
                          need_int(b, "max_attempts", 1, 10, 1), show, 0 if b.get("count_bonus") is False else 1, 0 if b.get("count_penalty") is False else 1,
                          0 if b.get("proctor") is False else 1, need_int(b, "proctor_max", 0, 50, 0), db.now()))
    tiers = [0] * len(vs)
    if plan is None:
        rnd = balanced_random(len(students), len(vs)) if mode == "random" else None
        plan = []
        for i, s in enumerate(students):
            if mode == "adaptive":
                var = adaptive_variation(c.con, s["id"], len(vs))
                tiers[var] += 1
            else:
                var = None if mode == "free" else (rnd[i] if rnd else i % len(vs))
            plan.append((s["id"], var))
    for sid, var in plan:
        c.con.execute("INSERT INTO assignment_students(assignment_id,student_id,variation) VALUES(?,?,?)", (acur.lastrowid, sid, var))
    audit(c.con, c.user["id"], "assign", f"{title} → lớp {cls['name']} ({len(plan)} HS, {mode})")
    out = {"id": acur.lastrowid, "students": len(plan)}
    if mode == "adaptive":
        out["tiers"] = tiers
    return out


def score10(score, mx):
    return round(score / mx * 10, 2) if mx else None


@route("GET", "/api/assignments", "any")
def r_assign_list(c):
    u, con = c.user, c.con
    if is_teacher(u):
        rows = con.execute("SELECT a.*, k.name cname FROM assignments a JOIN classes k ON k.id=a.class_id" +
                           ("" if u["role"] == "admin" else " WHERE a.owner_id=?") + " ORDER BY a.id DESC",
                           () if u["role"] == "admin" else (u["id"],)).fetchall()
        out = []
        for a in rows:
            tot = con.execute("SELECT COUNT(*) n FROM assignment_students WHERE assignment_id=?", (a["id"],)).fetchone()["n"]
            subs = con.execute("SELECT student_id, MAX(score*1.0/NULLIF(max_score,0)*10) best FROM submissions WHERE assignment_id=? AND submitted_at IS NOT NULL GROUP BY student_id", (a["id"],)).fetchall()
            bests = [s["best"] for s in subs if s["best"] is not None]
            out.append({"id": a["id"], "title": a["title"], "class_id": a["class_id"], "class_name": a["cname"], "due_at": a["due_at"],
                        "duration_min": a["duration_min"], "dist_mode": a["dist_mode"], "closed": bool(a["closed"]), "created_at": a["created_at"],
                        "max_attempts": a["max_attempts"], "show_result": a["show_result"], "count_bonus": bool(a["count_bonus"]), "count_penalty": bool(a["count_penalty"]), "proctor": bool(a["proctor"]), "proctor_max": a["proctor_max"],
                        "total": tot, "submitted": len(subs), "avg": round(sum(bests) / len(bests), 2) if bests else None})
        return {"assignments": out}
    if u["role"] == "student":
        rows = con.execute("SELECT a.*, k.name cname, s.variation FROM assignments a JOIN assignment_students s ON s.assignment_id=a.id "
                           "LEFT JOIN classes k ON k.id=a.class_id WHERE s.student_id=? ORDER BY a.id DESC", (u["id"],)).fetchall()
        out = []
        for a in rows:
            subs = con.execute("SELECT * FROM submissions WHERE assignment_id=? AND student_id=? ORDER BY id", (a["id"], u["id"])).fetchall()
            done = [s for s in subs if s["submitted_at"]]
            doing = [s for s in subs if not s["submitted_at"]]
            best = max((score10(s["score"], s["max_score"]) or 0 for s in done), default=None)
            out.append({"id": a["id"], "title": a["title"], "class_name": a["cname"], "due_at": a["due_at"], "duration_min": a["duration_min"],
                        "closed": bool(a["closed"]), "free": a["variation"] is None, "attempts": len(done), "max_attempts": a["max_attempts"],
                        "doing": bool(doing), "best": best, "show_result": a["show_result"], "reveal": can_reveal(a), "count_bonus": bool(a["count_bonus"]), "count_penalty": bool(a["count_penalty"]), "proctor": bool(a["proctor"]), "proctor_max": a["proctor_max"],
                        "last_submitted": done[-1]["submitted_at"] if done else None,
                        "last_sub_id": done[-1]["id"] if done else None})
        return {"assignments": out}
    raise ApiError(403, "Không có quyền")


@route("GET", r"/api/assignments/(\d+)", TEACHER_ROLES)
def r_assign_get(c):
    a = get_assignment(c.con, c.user, int(c.p[0]))
    ex = c.con.execute("SELECT * FROM exams WHERE id=?", (a["exam_id"],)).fetchone()
    return {"assignment": {"id": a["id"], "title": a["title"], "class_id": a["class_id"], "dist_mode": a["dist_mode"], "due_at": a["due_at"],
                           "duration_min": a["duration_min"], "max_attempts": a["max_attempts"], "closed": bool(a["closed"])},
            "exam": {"title": ex["title"], "subject": ex["subject"], "grade": ex["grade"], "topic": ex["topic"], "variations": json.loads(ex["variations"])}}


# Nghi khoanh bừa: làm quá nhanh. Thời gian làm = từ lúc học sinh bấm “Bắt đầu làm bài” đến lúc nộp.
FAST_SEC_PER_Q = int(os.environ.get("LBAI_FAST_SEC_PER_Q") or 15)   # trung bình dưới ngần này giây mỗi câu
FAST_VS_MEDIAN = 0.35                                                 # hoặc chưa bằng 35% thời gian trung vị của cả lớp (cần ≥ 4 bài đã nộp)


def spent_of(s):
    return max(0, s["submitted_at"] - s["started_at"]) if s["submitted_at"] and s["started_at"] else None


def fast_flag(spent, nq, median):
    """(làm quá nhanh?, lý do) của một bài đã nộp."""
    if spent is None or not nq:
        return False, ""
    if spent / nq < FAST_SEC_PER_Q:
        return True, f"trung bình {spent / nq:.0f} giây/câu (dưới {FAST_SEC_PER_Q} giây)"
    if median and spent < FAST_VS_MEDIAN * median:
        return True, f"chỉ bằng {spent * 100 // median}% thời gian trung vị của lớp"
    return False, ""


@route("GET", r"/api/assignments/(\d+)/results", TEACHER_ROLES)
def r_assign_results(c):
    a = get_assignment(c.con, c.user, int(c.p[0]))
    ex = c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()
    vs = json.loads(ex["variations"])
    codes = [v["code"] for v in vs]
    rows = c.con.execute("SELECT s.student_id, s.variation, u.name, u.username FROM assignment_students s JOIN users u ON u.id=s.student_id WHERE s.assignment_id=? ORDER BY u.name", (a["id"],)).fetchall()
    out = []
    for r in rows:
        subs = c.con.execute("SELECT * FROM submissions WHERE assignment_id=? AND student_id=? ORDER BY id", (a["id"], r["student_id"])).fetchall()
        done = [s for s in subs if s["submitted_at"]]
        best = max(done, key=lambda s: (s["score"] or 0) / (s["max_score"] or 1), default=None)
        var = best["variation"] if best else r["variation"]
        out.append({"student_id": r["student_id"], "name": r["name"], "username": r["username"],
                    "code": codes[var] if var is not None and var < len(codes) else None,
                    "status": "done" if done else ("doing" if subs else "todo"), "attempts": len(done),
                    "score": best["score"] if best else None, "max": best["max_score"] if best else None,
                    "score10": score10(best["score"], best["max_score"]) if best else None,
                    "late": bool(best["late"]) if best else False, "submitted_at": best["submitted_at"] if best else None,
                    "sub_id": best["id"] if best else None,
                    "spent_sec": spent_of(best) if best else None, "n_q": len(vs[var]["questions"]) if best and var is not None and var < len(vs) else None,
                    "proctor": proctor_view(best) if best else (proctor_view(subs[-1]) if subs else None)})
    spents = sorted(r["spent_sec"] for r in out if r["spent_sec"] is not None)
    median = spents[len(spents) // 2] if len(spents) >= 4 else None
    for r in out:
        r["fast"], r["fast_why"] = fast_flag(r["spent_sec"], r["n_q"], median)
        r["sec_per_q"] = round(r["spent_sec"] / r["n_q"], 1) if r["spent_sec"] is not None and r["n_q"] else None
    return {"results": out, "median_sec": median, "fast_n": sum(1 for r in out if r["fast"]), "fast_sec_per_q": FAST_SEC_PER_Q,
            "proctor": bool(a["proctor"]), "proctor_max": a["proctor_max"], "proctor_labels": PROCTOR_KINDS,
            "proctor_n": sum(1 for r in out if r["proctor"] and r["proctor"]["n"])}


@route("GET", r"/api/submissions/(\d+)", TEACHER_ROLES)
def r_sub_get(c):
    s = c.con.execute("SELECT * FROM submissions WHERE id=?", (int(c.p[0]),)).fetchone()
    if not s:
        raise ApiError(404, "Không tìm thấy bài làm")
    a = get_assignment(c.con, c.user, s["assignment_id"])
    ex = json.loads(c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()["variations"])
    stu = c.con.execute("SELECT name FROM users WHERE id=?", (s["student_id"],)).fetchone()
    manual = {str(r["qi"]): r["score"] for r in c.con.execute("SELECT qi,score FROM essay_grades WHERE submission_id=?", (s["id"],)).fetchall()}
    qs = ex[s["variation"]]["questions"]
    spent = spent_of(s)
    return {"student": stu["name"], "questions": qs, "code": ex[s["variation"]]["code"],
            "answers": json.loads(s["answers"] or "[]"), "details": json.loads(s["details"] or "[]"), "score": s["score"], "max": s["max_score"],
            "manual": manual, "points": grading.is_weighted(qs), "submitted": bool(s["submitted_at"]), "started_at": s["started_at"], "submitted_at": s["submitted_at"], "spent_sec": spent,
            "sec_per_q": round(spent / len(qs), 1) if spent is not None and qs else None, "fast": fast_flag(spent, len(qs), None)[0],
            "proctor": proctor_view(s), "proctor_labels": PROCTOR_KINDS}


def recompute_score(con, sub):
    """Điểm = câu chấm tự động + ý tự luận tự chấm + điểm giáo viên chấm tay, theo thang điểm của đề (xem grading.totals)."""
    manual = {r["qi"]: r["score"] for r in con.execute("SELECT qi,score FROM essay_grades WHERE submission_id=?", (sub["id"],)).fetchall()}
    total, mx = grading.totals(json.loads(sub["details"] or "[]"), manual)
    con.execute("UPDATE submissions SET score=?, max_score=? WHERE id=?", (total, mx, sub["id"]))
    return total, mx


@route("POST", r"/api/submissions/(\d+)/fix-answer", TEACHER_ROLES)
def r_sub_fix_answer(c):
    """Giáo viên xem bài làm thấy đáp án sai → sửa luôn: đáp án mới được cập nhật ở ngân hàng, mọi đề đã giao và bài tự luyện có câu đó, rồi chấm lại tất cả bài đã nộp."""
    s = c.con.execute("SELECT * FROM submissions WHERE id=?", (int(c.p[0]),)).fetchone()
    if not s:
        raise ApiError(404, "Không tìm thấy bài làm")
    a = get_assignment(c.con, c.user, s["assignment_id"])
    ex = c.con.execute("SELECT id, owner_id, variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()
    vs = json.loads(ex["variations"])
    qs = vs[s["variation"]]["questions"] if s["variation"] < len(vs) else []
    qi = c.body.get("qi")
    if isinstance(qi, bool) or not isinstance(qi, int) or not 0 <= qi < len(qs):
        raise ApiError(400, "Số câu không hợp lệ")
    q = qs[qi]
    if q.get("t") not in ("mcq", "tf", "short"):
        raise ApiError(400, "Câu tự luận không có đáp án để sửa (hãy chấm điểm tay)")
    snap = {k: q[k] for k in ("t", "q", "img", "opts", "sts", "ans") if k in q}
    new = _clean_answer(snap, c.body.get("answer"), "Đáp án mới")
    qid = str(q.get("id") or "")
    if qid:
        fx = apply_answer_fix(c.con, ex["owner_id"], qid, snap, new)
    else:   # câu không có mã trong ngân hàng (đề cũ): chỉ sửa trong chính mã đề này và chấm lại các bài cùng mã đề
        fx = {"bank": 0, "exams": 0, "submissions": 0, "changed": 0, "practice": 0, "practice_changed": 0, "skipped": 0}
        if not _set_key(q, snap, new):
            raise ApiError(409, "Không áp dụng được đáp án này cho câu hỏi")
        c.con.execute("UPDATE exams SET variations=? WHERE id=?", (json.dumps(vs, ensure_ascii=False), ex["id"]))
        fx["exams"] = 1
        for o in c.con.execute("SELECT s.* FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.exam_id=? AND s.variation=? AND s.submitted_at IS NOT NULL", (ex["id"], s["variation"])).fetchall():
            sc, mx, details = grading.grade(qs, json.loads(o["answers"] or "[]"), reveal=False)
            c.con.execute("UPDATE submissions SET score=?, max_score=?, details=? WHERE id=?", (sc, mx, json.dumps(details, ensure_ascii=False), o["id"]))
            sc2, mx2 = recompute_score(c.con, c.con.execute("SELECT * FROM submissions WHERE id=?", (o["id"],)).fetchone())
            fx["submissions"] += 1
            fx["changed"] += 1 if abs(sc2 - (o["score"] or 0)) > 1e-9 or mx2 != o["max_score"] else 0
    if not fx["exams"]:
        raise ApiError(409, "Không áp dụng được đáp án này cho đề đã giao")
    audit(c.con, c.user["id"], "fix_answer", f"bài làm {s['id']} · câu {qi + 1} · chấm lại {fx['submissions']} bài ({fx['changed']} đổi điểm)")
    fresh = c.con.execute("SELECT * FROM submissions WHERE id=?", (s["id"],)).fetchone()
    return {"ok": True, "affected": fx, "score": fresh["score"], "max": fresh["max_score"], "score10": score10(fresh["score"] or 0, fresh["max_score"] or 0)}


@route("POST", r"/api/submissions/(\d+)/grade", TEACHER_ROLES)
def r_sub_grade(c):
    s = c.con.execute("SELECT * FROM submissions WHERE id=?", (int(c.p[0]),)).fetchone()
    if not s:
        raise ApiError(404, "Không tìm thấy bài làm")
    get_assignment(c.con, c.user, s["assignment_id"])
    if not s["submitted_at"]:
        raise ApiError(400, "Học sinh chưa nộp bài này")
    grades = c.body.get("grades")
    if not isinstance(grades, dict) or not grades or len(grades) > 300:
        raise ApiError(400, "Thiếu điểm cần lưu")
    details = json.loads(s["details"] or "[]")
    for k, v in grades.items():
        try:
            qi = int(k)
        except (TypeError, ValueError):
            raise ApiError(400, "Số câu không hợp lệ")
        if not 0 <= qi < len(details) or details[qi].get("score") is not None:
            raise ApiError(400, f"Câu {qi + 1} đã được chấm tự động, không chấm tay được")
        if v is None or v == "":
            c.con.execute("DELETE FROM essay_grades WHERE submission_id=? AND qi=?", (s["id"], qi))
            continue
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 1:
            raise ApiError(400, f"Điểm câu {qi + 1} phải từ 0 đến 1")
        c.con.execute("INSERT OR REPLACE INTO essay_grades(submission_id,qi,score,graded_by,graded_at) VALUES(?,?,?,?,?)",
                      (s["id"], qi, float(v), c.user["id"], db.now()))
    sc, mx = recompute_score(c.con, s)
    audit(c.con, c.user["id"], "grade_essay", f"bài làm {s['id']}")
    return {"score": sc, "max": mx, "score10": score10(sc, mx)}


@route("POST", r"/api/assignments/(\d+)/close", TEACHER_ROLES)
def r_assign_close(c):
    a = get_assignment(c.con, c.user, int(c.p[0]))
    c.con.execute("UPDATE assignments SET closed=? WHERE id=?", (1 if c.body.get("closed") else 0, a["id"]))
    return {"ok": True}


@route("PATCH", r"/api/assignments/(\d+)", TEACHER_ROLES)
def r_assign_edit(c):
    """Gia hạn / đổi hạn nộp và số lần làm của bài đã giao."""
    a = get_assignment(c.con, c.user, int(c.p[0]))
    due = c.body.get("due_at", a["due_at"])
    if due in (None, "", 0):
        due = None
    elif isinstance(due, bool) or not isinstance(due, (int, float)) or due < 0:
        raise ApiError(400, "Hạn nộp không hợp lệ")
    else:
        due = int(due)
    att = need_int(c.body, "max_attempts", 1, 10, a["max_attempts"])
    show = show_result_value(c.body["show_result"]) if "show_result" in c.body else a["show_result"]
    flags = {}
    for k in ("count_bonus", "count_penalty"):
        flags[k] = a[k]
        if k in c.body:
            if not isinstance(c.body[k], bool):
                raise ApiError(400, f"“{k}” phải là true hoặc false")
            flags[k] = 1 if c.body[k] else 0
    proc = a["proctor"]
    if "proctor" in c.body:
        if not isinstance(c.body["proctor"], bool):
            raise ApiError(400, "“proctor” phải là true hoặc false")
        proc = 1 if c.body["proctor"] else 0
    pmax = need_int(c.body, "proctor_max", 0, 50, a["proctor_max"])
    c.con.execute("UPDATE assignments SET due_at=?, max_attempts=?, show_result=?, count_bonus=?, count_penalty=?, proctor=?, proctor_max=? WHERE id=?",
                  (due, att, show, flags["count_bonus"], flags["count_penalty"], proc, pmax, a["id"]))
    note = "".join(f" · {lab} {'có' if flags[k] else 'không'}" for k, lab in (("count_bonus", "cộng điểm"), ("count_penalty", "trừ điểm")) if flags[k] != a[k])
    audit(c.con, c.user["id"], "edit_assignment", a["title"] + note)
    return {"ok": True}


def assignment_roster(con, a):
    """Học sinh của lớp (đang hoạt động) và học sinh đã được giao bài, kèm mã đề và tình trạng làm bài."""
    links = {r["student_id"]: r["variation"] for r in con.execute("SELECT student_id, variation FROM assignment_students WHERE assignment_id=?", (a["id"],)).fetchall()}
    rows = con.execute("SELECT id, name, username FROM users WHERE role='student' AND ((class_id=? AND active=1) OR id IN (SELECT student_id FROM assignment_students WHERE assignment_id=?)) ORDER BY name",
                       (a["class_id"], a["id"])).fetchall()
    out = []
    for r in rows:
        subs = con.execute("SELECT submitted_at FROM submissions WHERE assignment_id=? AND student_id=?", (a["id"], r["id"])).fetchall()
        out.append({"id": r["id"], "name": r["name"], "username": r["username"], "assigned": r["id"] in links,
                    "variation": links.get(r["id"]), "started": bool(subs), "doing": any(s["submitted_at"] is None for s in subs)})
    return out


@route("GET", r"/api/assignments/(\d+)/students", TEACHER_ROLES)
def r_assign_students(c):
    a = get_assignment(c.con, c.user, int(c.p[0]))
    ex = json.loads(c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()["variations"])
    return {"variations": [{"code": v["code"], "name": v["name"], "count": len(v["questions"])} for v in ex],
            "students": assignment_roster(c.con, a)}


@route("POST", r"/api/assignments/(\d+)/students", TEACHER_ROLES)
def r_assign_students_set(c):
    """Giáo viên đổi mã đề / giao thêm / bỏ giao cho từng học sinh của bài đã giao.
    Học sinh đang làm dở giữ nguyên mã đề của lượt đang làm; mã đề mới áp dụng từ lượt làm sau."""
    a = get_assignment(c.con, c.user, int(c.p[0]))
    vm = c.body.get("variation_map")
    if not isinstance(vm, dict) or not vm or len(vm) > 500:
        raise ApiError(400, "Thiếu bảng chỉ định mã đề")
    n = len(json.loads(c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()["variations"]))
    roster = {s["id"]: s for s in assignment_roster(c.con, a)}
    changed = 0
    for k, v in vm.items():
        try:
            sid = int(k)
        except (TypeError, ValueError):
            raise ApiError(400, "Học sinh không hợp lệ")
        s = roster.get(sid)
        if not s:
            raise ApiError(404, "Học sinh không thuộc lớp của bài này")
        var = parse_var_choice(v, n)
        if var == "none":
            if not s["assigned"]:
                continue
            if s["started"]:
                raise ApiError(400, f"{s['name']} đã làm bài này nên không bỏ giao được")
            c.con.execute("DELETE FROM assignment_students WHERE assignment_id=? AND student_id=?", (a["id"], sid))
        elif s["assigned"]:
            if s["variation"] == var:
                continue
            c.con.execute("UPDATE assignment_students SET variation=? WHERE assignment_id=? AND student_id=?", (var, a["id"], sid))
        else:
            c.con.execute("INSERT INTO assignment_students(assignment_id,student_id,variation) VALUES(?,?,?)", (a["id"], sid, var))
        changed += 1
    if changed:
        c.con.execute("UPDATE assignments SET dist_mode='manual' WHERE id=?", (a["id"],))
        audit(c.con, c.user["id"], "assign_variations", f"{a['title']} ({changed} HS)")
    return {"ok": True, "changed": changed}


@route("DELETE", r"/api/assignments/(\d+)", TEACHER_ROLES)
def r_assign_del(c):
    a = get_assignment(c.con, c.user, int(c.p[0]))
    c.con.execute("DELETE FROM essay_grades WHERE submission_id IN (SELECT id FROM submissions WHERE assignment_id=?)", (a["id"],))
    c.con.execute("DELETE FROM submissions WHERE assignment_id=?", (a["id"],))
    c.con.execute("DELETE FROM assignment_students WHERE assignment_id=?", (a["id"],))
    c.con.execute("DELETE FROM assignments WHERE id=?", (a["id"],))
    c.con.execute("DELETE FROM exams WHERE id=? AND NOT EXISTS(SELECT 1 FROM assignments WHERE exam_id=exams.id)", (a["exam_id"],))
    audit(c.con, c.user["id"], "delete_assignment", a["title"])
    return {"ok": True}


# ---------- học sinh làm bài ----------
def student_assignment(c, aid):
    a = get_assignment(c.con, c.user, aid, teacher_side=False)
    link = c.con.execute("SELECT * FROM assignment_students WHERE assignment_id=? AND student_id=?", (aid, c.user["id"])).fetchone()
    if not link:
        raise ApiError(404, "Bài này không được giao cho bạn")
    return a, link


@route("POST", r"/api/assignments/(\d+)/start", ("student",))
def r_start(c):
    a, link = student_assignment(c, int(c.p[0]))
    now = db.now()
    if a["closed"]:
        raise ApiError(403, "Bài đã đóng")
    if a["due_at"] and now > a["due_at"]:
        raise ApiError(403, "Đã quá hạn nộp bài")
    ex = json.loads(c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()["variations"])
    subs = c.con.execute("SELECT * FROM submissions WHERE assignment_id=? AND student_id=? ORDER BY id", (a["id"], c.user["id"])).fetchall()
    doing = next((s for s in subs if not s["submitted_at"]), None)
    done = [s for s in subs if s["submitted_at"]]
    if doing:
        var = doing["variation"]
        sid, started = doing["id"], doing["started_at"]
    else:
        if len(done) >= a["max_attempts"]:
            raise ApiError(403, "Bạn đã hết số lần làm bài")
        var = link["variation"]
        if var is None:
            var = c.body.get("variation")
            if not isinstance(var, int) or not 0 <= var < len(ex):
                raise ApiError(400, "Hãy chọn mã đề")
        cur = c.con.execute("INSERT INTO submissions(assignment_id,student_id,variation,attempt,started_at) VALUES(?,?,?,?,?)",
                            (a["id"], c.user["id"], var, len(done) + 1, now))
        sid, started = cur.lastrowid, now
    v = ex[var]
    remain = max(0, a["duration_min"] * 60 - (now - started)) if a["duration_min"] else None
    pn = 0
    if a["proctor"]:
        cl = c.body.get("client")
        row = c.con.execute("SELECT * FROM submissions WHERE id=?", (sid,)).fetchone()
        pr = proctor_load(row)
        if isinstance(cl, str) and re.fullmatch(r"[A-Za-z0-9_-]{6,40}", cl):
            cls_ = pr.setdefault("clients", [])
            if cl not in cls_:
                if cls_:   # bài đang làm dở được mở ở một tab / thiết bị khác
                    proctor_add(pr, [("newclient", None)], now - started)
                if len(cls_) < 20:
                    cls_.append(cl)
                proctor_save(c.con, sid, pr)
        pn = pr.get("n", 0)
    return {"submission_id": sid, "code": v["code"], "title": a["title"], "duration_min": a["duration_min"], "remaining": remain,
            "proctor": {"on": bool(a["proctor"]), "max": a["proctor_max"], "n": pn},
            "pages": var_pages(v), "questions": [grading.sanitize_question(q) for q in v["questions"]]}


# ---------- Giám sát chống gian lận khi làm bài online ----------
# Trình duyệt báo các sự kiện nghi vấn trong lúc làm bài; máy chủ ghi số lần theo loại và nhật ký (giây tính từ lúc bắt đầu).
# Trang web KHÔNG thể biết chắc học sinh chụp màn hình bằng phím cứng điện thoại hay chụp bằng máy khác: đây là dấu hiệu để giáo viên xem xét, không phải bằng chứng.
PROCTOR_KINDS = {"hidden": "Rời khỏi trang bài làm (chuyển tab / mở ứng dụng khác)", "blur": "Chuyển sang cửa sổ khác",
                 "print": "Bấm phím chụp màn hình", "copy": "Sao chép nội dung đề", "paste": "Dán nội dung vào bài làm",
                 "fullscreen": "Thoát chế độ toàn màn hình", "multitab": "Mở bài làm ở hai tab cùng lúc",
                 "newclient": "Mở lại bài làm ở tab / thiết bị khác"}
PROCTOR_UNCOUNTED = {"newclient"}   # chỉ ghi lại (có thể do mở lại trình duyệt), không tính là vi phạm
PROCTOR_MAX_EV = 200


def proctor_load(sub):
    try:
        p = json.loads(sub["proctor"] or "{}")
        return p if isinstance(p, dict) else {}
    except (ValueError, TypeError, IndexError, KeyError):
        return {}


def proctor_add(p, items, at):
    by, ev = p.setdefault("by", {}), p.setdefault("ev", [])
    for k, sec in items:
        if k == "return":   # quay lại trang: gắn thời gian vắng mặt vào sự kiện rời trang gần nhất
            if ev and len(ev[-1]) == 2 and ev[-1][1] in ("hidden", "blur") and isinstance(sec, int):
                ev[-1].append(sec)
            continue
        if k not in PROCTOR_KINDS:
            continue
        by[k] = by.get(k, 0) + 1
        if k not in PROCTOR_UNCOUNTED:
            p["n"] = p.get("n", 0) + 1
        if len(ev) < PROCTOR_MAX_EV:
            ev.append([max(0, int(at)), k])
    return p


def proctor_save(con, sid, p):
    con.execute("UPDATE submissions SET proctor=? WHERE id=?", (json.dumps(p, ensure_ascii=False, separators=(",", ":")), sid))


def proctor_view(sub):
    p = proctor_load(sub)
    return {"n": p.get("n", 0), "by": p.get("by", {}), "ev": p.get("ev", []), "auto": bool(p.get("auto")), "devices": len(p.get("clients", []))}


@route("POST", r"/api/assignments/(\d+)/proctor", ("student",))
def r_proctor(c):
    """Học sinh (trình duyệt) báo sự kiện nghi vấn khi đang làm bài: rời trang, chuyển cửa sổ, phím chụp màn hình, sao chép/dán, mở nhiều tab."""
    a, link = student_assignment(c, int(c.p[0]))
    sub = c.con.execute("SELECT * FROM submissions WHERE assignment_id=? AND student_id=? AND submitted_at IS NULL ORDER BY id DESC", (a["id"], c.user["id"])).fetchone()
    if not sub:
        raise ApiError(400, "Không có bài làm đang mở")
    if not a["proctor"]:
        return {"on": False}
    evs = c.body.get("events")
    if not isinstance(evs, list) or not 1 <= len(evs) <= 20:
        raise ApiError(400, "Dữ liệu giám sát không hợp lệ")
    items = []
    for e in evs:
        k = e.get("k") if isinstance(e, dict) else None
        if k not in PROCTOR_KINDS and k != "return":
            raise ApiError(400, "Loại sự kiện không hợp lệ")
        sec = e.get("sec")
        items.append((k, min(int(sec), 86400) if isinstance(sec, (int, float)) and not isinstance(sec, bool) and sec >= 0 else None))
    p = proctor_add(proctor_load(sub), items, db.now() - sub["started_at"])
    proctor_save(c.con, sub["id"], p)
    n, mx = p.get("n", 0), a["proctor_max"]
    return {"on": True, "n": n, "max": mx, "auto": bool(mx and n >= mx)}


@route("GET", r"/api/assignments/(\d+)/variations", ("student",))
def r_variations(c):
    a, link = student_assignment(c, int(c.p[0]))
    if link["variation"] is not None:
        raise ApiError(400, "Mã đề đã được giáo viên phân sẵn")
    ex = json.loads(c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()["variations"])
    return {"variations": [{"idx": i, "code": v["code"], "name": v["name"], "desc": v["desc"], "count": len(v["questions"])} for i, v in enumerate(ex)]}


ESSAY_MAX_TEXT, ESSAY_MAX_PHOTOS, ANSWERS_MAX = 20000, 8, 200000


def normalize_answers(con, user_id, qs, answers) -> list:
    """Chuẩn hóa bài làm câu tự luận: chuỗi (kiểu cũ) hoặc {text, photos, parts}; chỉ giữ ảnh do chính học sinh tải lên."""
    out = list(answers)
    for i, (q, a) in enumerate(zip(qs, out)):
        if q.get("t") != "essay":
            continue
        if isinstance(a, str):
            out[i] = a[:ESSAY_MAX_TEXT]
            continue
        if not isinstance(a, dict):
            out[i] = None
            continue
        d = {}
        if isinstance(a.get("text"), str):
            d["text"] = a["text"][:ESSAY_MAX_TEXT]
        if isinstance(a.get("photos"), list):
            photos = []
            for x in a["photos"][:50]:
                if len(photos) < ESSAY_MAX_PHOTOS and valid_img_id(x) and x not in photos and \
                        con.execute("SELECT 1 FROM images WHERE id=? AND owner_id=?", (x, user_id)).fetchone():
                    photos.append(x)
            d["photos"] = photos
        if isinstance(a.get("parts"), dict):
            d["parts"] = {k: v[:60] for k, v in list(a["parts"].items())[:30] if len(k) <= 12 and isinstance(v, str)}
        out[i] = d
    if len(json.dumps(out, ensure_ascii=False)) > ANSWERS_MAX:
        raise ApiError(400, "Bài làm quá dài — hãy rút gọn phần tự luận hoặc chụp ảnh bài làm")
    return out


@route("POST", "/api/answer-photos", ("student",))
def r_answer_photo(c):
    """Học sinh chụp bài làm tự luận (JPEG/PNG, tối đa 3 MB, 80 ảnh mỗi 24 giờ)."""
    if c.con.execute("SELECT COUNT(*) n FROM images WHERE owner_id=? AND kind='answer' AND created_at>?", (c.user["id"], db.now() - 86400)).fetchone()["n"] >= 80:
        raise ApiError(429, "Bạn đã tải quá nhiều ảnh bài làm hôm nay, hãy thử lại sau")
    data = c.body.get("data") or ""
    m = re.fullmatch(r"data:(image/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)", data) if isinstance(data, str) else None
    if not m:
        raise ApiError(400, "Ảnh không hợp lệ (chỉ nhận JPEG/PNG)")
    try:
        raw = base64.b64decode(m.group(2))
    except ValueError:
        raise ApiError(400, "Ảnh không hợp lệ (chỉ nhận JPEG/PNG)")
    if len(raw) > 3 * 1024 * 1024:
        raise ApiError(400, "Ảnh quá lớn (tối đa 3 MB)")
    iid = secrets.token_hex(12)
    c.con.execute("INSERT INTO images(id,owner_id,mime,data,created_at,kind) VALUES(?,?,?,?,?,'answer')", (iid, c.user["id"], m.group(1), raw, db.now()))
    return {"id": iid}


@route("POST", r"/api/assignments/(\d+)/submit", ("student",))
def r_submit(c):
    a, link = student_assignment(c, int(c.p[0]))
    sub = c.con.execute("SELECT * FROM submissions WHERE assignment_id=? AND student_id=? AND submitted_at IS NULL ORDER BY id DESC", (a["id"], c.user["id"])).fetchone()
    if not sub:
        raise ApiError(400, "Không có bài làm đang mở (có thể đã nộp rồi)")
    answers = c.body.get("answers")
    if not isinstance(answers, list) or len(answers) > 300:
        raise ApiError(400, "Dữ liệu bài làm không hợp lệ")
    ex = json.loads(c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()["variations"])
    qs = ex[sub["variation"]]["questions"]
    now = db.now()
    late = 1 if (a["duration_min"] and now > sub["started_at"] + a["duration_min"] * 60 + 60) or (a["due_at"] and now > a["due_at"] + 60) else 0
    # lưu bài làm không kèm đáp án; đáp án và lời giải được gắn lúc học sinh xem lại (theo chế độ giáo viên chọn)
    answers = normalize_answers(c.con, c.user["id"], qs, answers)
    sc, mx, details = grading.grade(qs, answers, reveal=False)
    c.con.execute("UPDATE submissions SET answers=?, score=?, max_score=?, details=?, late=?, submitted_at=? WHERE id=?",
                  (json.dumps(answers, ensure_ascii=False), sc, mx, json.dumps(details, ensure_ascii=False), late, now, sub["id"]))
    if a["proctor"] and c.body.get("proctor_auto") is True:   # trình duyệt tự nộp vì vi phạm đủ số lần giáo viên đặt
        pr = proctor_load(sub)
        pr["auto"] = True
        proctor_save(c.con, sub["id"], pr)
    res = {"score": sc, "max": mx, "score10": score10(sc, mx), "late": bool(late), "essay": sum(1 for q in qs if q.get("t") == "essay"),
           "essay_pending": sum(1 for d in details if d["t"] == "essay" and not d.get("auto", {}).get("all")),
           "points": grading.is_weighted(qs), "submission_id": sub["id"]}
    if can_reveal(a, now):
        res["details"] = grading.reveal_details(qs, details)
        res["questions"] = [grading.sanitize_question(q) for q in qs]
        res["pages"] = var_pages(ex[sub["variation"]])
    else:
        res["reveal_note"] = reveal_note(a)
    return res


@route("GET", r"/api/assignments/(\d+)/my", ("student",))
def r_my(c):
    a, _ = student_assignment(c, int(c.p[0]))
    rows = c.con.execute("SELECT * FROM submissions WHERE assignment_id=? AND student_id=? AND submitted_at IS NOT NULL ORDER BY id DESC", (a["id"], c.user["id"])).fetchall()
    return {"submissions": [{"id": s["id"], "attempt": s["attempt"], "score": s["score"], "max": s["max_score"], "score10": score10(s["score"], s["max_score"]),
                             "submitted_at": s["submitted_at"], "late": bool(s["late"])} for s in rows]}


@route("GET", r"/api/assignments/(\d+)/my/(\d+)", ("student",))
def r_my_review(c):
    """Học sinh xem lại một lần nộp bài: bài làm của mình, đúng/sai từng câu; đáp án và lời giải khi giáo viên cho phép."""
    a, _ = student_assignment(c, int(c.p[0]))
    s = c.con.execute("SELECT * FROM submissions WHERE id=? AND assignment_id=? AND student_id=? AND submitted_at IS NOT NULL",
                      (int(c.p[1]), a["id"], c.user["id"])).fetchone()
    if not s:
        raise ApiError(404, "Không tìm thấy bài làm")
    v = json.loads(c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()["variations"])[s["variation"]]
    qs, details = v["questions"], json.loads(s["details"] or "[]")
    answers = json.loads(s["answers"] or "[]")
    details = [details[i] if i < len(details) else {"i": i, "t": q.get("t"), "score": None, "given": answers[i] if i < len(answers) else None}
               for i, q in enumerate(qs)]
    manual = {r["qi"]: r["score"] for r in c.con.execute("SELECT qi,score FROM essay_grades WHERE submission_id=?", (s["id"],)).fetchall()}
    reveal = can_reveal(a)
    out = {"title": a["title"], "code": v["code"], "attempt": s["attempt"], "score": s["score"], "max": s["max_score"],
           "score10": score10(s["score"], s["max_score"]), "submitted_at": s["submitted_at"], "late": bool(s["late"]), "reveal": reveal,
           "points": grading.is_weighted(qs), "pages": var_pages(v), "questions": [grading.sanitize_question(q) for q in qs],
           "details": grading.reveal_details(qs, details, manual) if reveal else grading.hide_details(details, manual)}
    if not reveal:
        out["reveal_note"] = reveal_note(a)
    return out


@route("GET", "/api/children", ("parent",))
def r_children(c):
    kids = c.con.execute("SELECT u.id,u.name,u.class_id FROM users u JOIN parent_links l ON l.student_id=u.id WHERE l.parent_id=?", (c.user["id"],)).fetchall()
    out = []
    for k in kids:
        cls = c.con.execute("SELECT name FROM classes WHERE id=?", (k["class_id"],)).fetchone() if k["class_id"] else None
        rows = c.con.execute("SELECT a.title, s.score, s.max_score, s.submitted_at FROM submissions s JOIN assignments a ON a.id=s.assignment_id "
                             "WHERE s.student_id=? AND s.submitted_at IS NOT NULL ORDER BY s.submitted_at DESC LIMIT 20", (k["id"],)).fetchall()
        res = [{"title": r["title"], "score10": score10(r["score"], r["max_score"]), "at": r["submitted_at"]} for r in rows]
        pend = c.con.execute("SELECT COUNT(*) n FROM assignment_students s JOIN assignments a ON a.id=s.assignment_id WHERE s.student_id=? AND a.closed=0 AND NOT EXISTS("
                             "SELECT 1 FROM submissions x WHERE x.assignment_id=a.id AND x.student_id=s.student_id AND x.submitted_at IS NOT NULL)", (k["id"],)).fetchone()["n"]
        vals = [r["score10"] for r in res if r["score10"] is not None]
        out.append({"id": k["id"], "name": k["name"], "class_name": cls["name"] if cls else "", "results": res, "pending": pend,
                    "avg": round(sum(vals) / len(vals), 2) if vals else None, "practice": practice_stats(c.con, k["id"])})
    return {"children": out}


@route("GET", "/api/my-results", ("student",))
def r_my_results(c):
    rows = c.con.execute("SELECT a.title, s.score, s.max_score, s.submitted_at FROM submissions s JOIN assignments a ON a.id=s.assignment_id "
                         "WHERE s.student_id=? AND s.submitted_at IS NOT NULL ORDER BY s.submitted_at DESC LIMIT 30", (c.user["id"],)).fetchall()
    res = [{"title": r["title"], "score10": score10(r["score"], r["max_score"]), "at": r["submitted_at"]} for r in rows]
    vals = [r["score10"] for r in res if r["score10"] is not None]
    return {"results": res, "avg": round(sum(vals) / len(vals), 2) if vals else None}


# ---------- học sinh báo đáp án sai (kèm ảnh) · giáo viên / quản trị duyệt ----------
REPORT_MAX_PENDING = 30
REPORT_MAX_IMAGES = 3


@route("POST", "/api/reports/image", ("student",))
def r_report_image(c):
    """Học sinh tải ảnh đính kèm báo cáo (chụp lời giải / sách / đề gốc…). Tối đa 3 MB, 30 ảnh mỗi ngày."""
    if c.con.execute("SELECT COUNT(*) n FROM images WHERE owner_id=? AND kind<>'answer' AND created_at>?", (c.user["id"], db.now() - 86400)).fetchone()["n"] >= 30:
        raise ApiError(429, "Bạn đã tải quá nhiều ảnh hôm nay, hãy thử lại vào ngày mai")
    data = c.body.get("data") or ""
    m = re.fullmatch(r"data:(image/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)", data)
    if not m:
        raise ApiError(400, "Ảnh không hợp lệ (chỉ nhận JPEG/PNG)")
    raw = base64.b64decode(m.group(2))
    if len(raw) > 3 * 1024 * 1024:
        raise ApiError(400, "Ảnh quá lớn (tối đa 3 MB)")
    iid = secrets.token_hex(12)
    c.con.execute("INSERT INTO images(id,owner_id,mime,data,created_at) VALUES(?,?,?,?,?)", (iid, c.user["id"], m.group(1), raw, db.now()))
    return {"id": iid}


def _report_question(c, b):
    """Câu hỏi học sinh báo sai: (nguồn, mã nguồn, mã bài giao, người duyệt, thứ tự câu, câu hỏi). Chỉ báo được khi đã được xem đáp án."""
    src = b.get("source")
    qi = need_int(b, "qi", 0, 999)
    sid = need_int(b, "source_id", 1)
    if src == "assignment":
        sub = c.con.execute("SELECT * FROM submissions WHERE id=? AND student_id=? AND submitted_at IS NOT NULL", (sid, c.user["id"])).fetchone()
        if not sub:
            raise ApiError(404, "Không tìm thấy bài làm")
        a, _ = student_assignment(c, sub["assignment_id"])
        if not can_reveal(a):
            raise ApiError(403, "Bạn chỉ báo được đáp án sai khi đã được xem đáp án của bài này")
        qs = json.loads(c.con.execute("SELECT variations FROM exams WHERE id=?", (a["exam_id"],)).fetchone()["variations"])[sub["variation"]]["questions"]
        owner, aid = a["owner_id"], a["id"]
    elif src == "practice":
        p = own_practice(c, sid)
        if not p["submitted_at"]:
            raise ApiError(400, "Bài luyện tập chưa nộp")
        qs = json.loads(p["questions"])
        owner, aid = _owner_of(c.con, c.user["class_id"]), None
        if owner is None:
            raise ApiError(400, "Tài khoản chưa thuộc lớp nào nên không gửi báo cáo được")
    else:
        raise ApiError(400, "Nguồn báo cáo không hợp lệ")
    if qi >= len(qs):
        raise ApiError(400, "Không có câu này trong bài")
    q = qs[qi]
    if not grading.has_key(q):
        raise ApiError(400, "Câu này không có đáp án chấm tự động nên không báo đáp án được")
    return src, sid, aid, owner, qi, q


def _clean_answer(snap, v, what="Đáp án"):
    """Kiểm tra đáp án (do học sinh đề xuất hoặc giáo viên chọn) theo đúng dạng câu của ảnh chụp câu hỏi; trả về dạng lưu."""
    if isinstance(snap.get("sts"), list):
        if not isinstance(v, list) or len(v) != len(snap["sts"]) or any(x not in (0, 1) or isinstance(x, bool) for x in v):
            raise ApiError(400, f"{what} đúng/sai phải đủ {len(snap['sts'])} ý, mỗi ý Đúng hoặc Sai")
        return list(v)
    if snap.get("t") == "short":
        t = str(v if v is not None else "").strip()
        if not t or len(t) > 60:
            raise ApiError(400, f"{what} trả lời ngắn không được để trống (tối đa 60 ký tự)")
        return t
    opts = snap.get("opts") or []
    i = v.get("idx") if isinstance(v, dict) else v
    if isinstance(i, bool) or not isinstance(i, int) or not 0 <= i < len(opts):
        raise ApiError(400, f"{what} trắc nghiệm không hợp lệ")
    return {"idx": i, "text": str(opts[i])}


# ---------- hỏi bài: học sinh gửi đề (ảnh / chữ), AI giải; giáo viên của lớp xem và trả lời khi AI không chắc ----------
HELP_MAX_IMAGES = 4
HELP_DAILY = 20


def _help_dict(con, r, teacher=False):
    d = {"id": r["id"], "subject": r["subject"], "text": r["text"], "images": json.loads(r["images"] or "[]"), "status": r["status"], "asked_teacher": bool(r["asked_teacher"]),
         "created_at": r["created_at"], "answered_at": r["answered_at"], "teacher_answer": r["teacher_answer"], "verified": bool(r["teacher_verified"]), "seen": bool(r["student_seen"]),
         "ai": ({"answer": r["ai_answer"] or "", "solution": r["ai_solution"] or "", "conf": r["ai_conf"] or "low", "note": r["ai_note"] or ""} if r["ai_conf"] else None),
         "ai_error": r["ai_error"] or "", "pending": bool(r["ai_pending"])}
    if r["teacher_id"]:
        t = con.execute("SELECT name FROM users WHERE id=?", (r["teacher_id"],)).fetchone()
        d["teacher_name"] = t["name"] if t else ""
    if teacher:
        st = con.execute("SELECT name FROM users WHERE id=?", (r["student_id"],)).fetchone()
        cl = con.execute("SELECT name FROM classes WHERE id=?", (r["class_id"],)).fetchone() if r["class_id"] else None
        d["student"] = st["name"] if st else "?"
        d["class_name"] = cl["name"] if cl else ""
    return d


def _help_for_teacher(c, hid):
    r = c.con.execute("SELECT * FROM help_requests WHERE id=?", (hid,)).fetchone()
    if not r:
        raise ApiError(404, "Không tìm thấy câu hỏi")
    if c.user["role"] != "admin" and r["class_id"] not in {k["id"] for k in visible_classes(c.con, c.user)}:
        raise ApiError(404, "Không tìm thấy câu hỏi")
    return r


@route("POST", "/api/help/image", ("student",))
def r_help_image(c):
    return r_report_image(c)


def _help_run_ai(hid, uid, blobs, text, subject):
    """Chạy nền: cho AI giải rồi ghi kết quả. AI chắc chắn → trạng thái ai; không chắc / lỗi → chuyển giáo viên."""
    res, err = None, ""
    try:
        res = ai.tutor(uid, blobs, text, subject)
    except ai.AiError as e:
        err = e.msg
    except Exception as e:   # pragma: no cover - lỗi bất ngờ: vẫn phải chuyển cho giáo viên, không để học sinh chờ mãi
        err = "AI gặp lỗi (" + type(e).__name__ + ")"
    status = "ai" if res and res["answer"] and res["solution"] and res["conf"] != "low" else "waiting"
    con = db.connect()
    try:
        con.execute("UPDATE help_requests SET status=?, ai_answer=?, ai_solution=?, ai_conf=?, ai_note=?, ai_error=?, ai_pending=0 WHERE id=? AND ai_pending=1 AND status='waiting'",
                    (status, res and res["answer"], res and res["solution"], res and res["conf"], res and res["note"], err, hid))
        con.commit()
    finally:
        con.close()


def _help_expire(con):
    """Câu hỏi nhờ AI quá 7 phút mà chưa có kết quả (máy chủ khởi động lại giữa chừng…) → chuyển cho giáo viên."""
    con.execute("UPDATE help_requests SET ai_pending=0, ai_error='AI trả lời quá lâu — câu hỏi đã chuyển cho thầy cô (bạn có thể bấm “Nhờ AI giải lại”).' WHERE ai_pending=1 AND created_at<?", (db.now() - 420,))


@route("POST", "/api/help", ("student",))
def r_help_new(c):
    """Học sinh gửi đề (ảnh đã tải qua /api/help/image và / hoặc chữ). AI giải ngay; nếu AI không chắc hoặc chưa bật thì chuyển cho giáo viên của lớp."""
    text = str(c.body.get("text") or "").strip()[:4000]
    subject = str(c.body.get("subject") or "").strip()[:40]
    imgs = c.body.get("images") or []
    if not isinstance(imgs, list) or len(imgs) > HELP_MAX_IMAGES or len(set(map(str, imgs))) != len(imgs):
        raise ApiError(400, f"Đính kèm tối đa {HELP_MAX_IMAGES} ảnh")
    blobs = []
    for i in imgs:
        row = c.con.execute("SELECT mime, data FROM images WHERE id=? AND owner_id=?", (i, c.user["id"])).fetchone() if valid_img_id(i) else None
        if not row:
            raise ApiError(400, "Ảnh đính kèm không hợp lệ")
        blobs.append((row["mime"], bytes(row["data"])))
    if not text and not blobs:
        raise ApiError(400, "Hãy chụp / tải ảnh đề bài hoặc gõ nội dung câu hỏi")
    if c.con.execute("SELECT COUNT(*) n FROM help_requests WHERE student_id=? AND created_at>?", (c.user["id"], db.now() - 86400)).fetchone()["n"] >= HELP_DAILY:
        raise ApiError(429, f"Hôm nay bạn đã hỏi {HELP_DAILY} câu rồi, hãy thử lại vào ngày mai")
    use_ai = ai.configured()
    err = "" if use_ai else "AI chưa được bật — câu hỏi đã gửi cho thầy cô."
    cur = c.con.execute("INSERT INTO help_requests(student_id, class_id, subject, text, images, status, ai_error, ai_pending, created_at) VALUES(?,?,?,?,?,'waiting',?,?,?)",
                        (c.user["id"], c.user["class_id"], subject, text, json.dumps(imgs), err, 1 if use_ai else 0, db.now()))
    hid = cur.lastrowid
    c.con.commit()   # câu hỏi đã được ghi trước khi luồng nền chạy
    if use_ai:
        threading.Thread(target=_help_run_ai, args=(hid, c.user["id"], blobs, text, subject), daemon=True).start()
    return _help_dict(c.con, c.con.execute("SELECT * FROM help_requests WHERE id=?", (hid,)).fetchone())


@route("GET", "/api/help", ("student", "teacher", "admin"))
def r_help_list(c):
    _help_expire(c.con)
    if c.user["role"] == "student":
        rows = c.con.execute("SELECT * FROM help_requests WHERE student_id=? ORDER BY id DESC LIMIT 100", (c.user["id"],)).fetchall()
        unseen = c.con.execute("SELECT COUNT(*) n FROM help_requests WHERE student_id=? AND status='answered' AND student_seen=0", (c.user["id"],)).fetchone()["n"]
        return {"requests": [_help_dict(c.con, r) for r in rows], "unseen": unseen}
    where, args = ["1=1"], []
    if c.user["role"] != "admin":
        ids = [k["id"] for k in visible_classes(c.con, c.user)]
        if not ids:
            return {"requests": [], "waiting": 0}
        where.append(f"class_id IN ({','.join('?' * len(ids))})")
        args += ids
    waiting = c.con.execute(f"SELECT COUNT(*) n FROM help_requests WHERE status='waiting' AND ai_pending=0 AND {' AND '.join(where)}", args).fetchone()["n"]
    st = c.query.get("status") or "waiting"
    if st == "none":   # chỉ lấy số câu đang chờ (hiện trên tab / chuông)
        return {"requests": [], "waiting": waiting}
    if st in ("waiting", "ai", "answered", "closed"):
        where.append("status=?")
        args.append(st)
        if st == "waiting":
            where.append("ai_pending=0")   # đang chờ AI thì chưa cần giáo viên
    rows = c.con.execute(f"SELECT * FROM help_requests WHERE {' AND '.join(where)} ORDER BY id DESC LIMIT 200", args).fetchall()
    return {"requests": [_help_dict(c.con, r, True) for r in rows], "waiting": waiting}


@route("POST", r"/api/help/(\d+)/ask-teacher", ("student",))
def r_help_ask(c):
    r = c.con.execute("SELECT * FROM help_requests WHERE id=? AND student_id=?", (int(c.p[0]), c.user["id"])).fetchone()
    if not r:
        raise ApiError(404, "Không tìm thấy câu hỏi")
    if r["status"] in ("ai", "closed"):
        c.con.execute("UPDATE help_requests SET status='waiting', asked_teacher=1, student_seen=1 WHERE id=?", (r["id"],))
    return {"ok": True}


@route("POST", r"/api/help/(\d+)/retry-ai", ("student",))
def r_help_retry(c):
    """Học sinh bấm “Nhờ AI giải lại” khi AI lỗi / quá tải / không chắc và thầy cô chưa trả lời."""
    r = c.con.execute("SELECT * FROM help_requests WHERE id=? AND student_id=?", (int(c.p[0]), c.user["id"])).fetchone()
    if not r:
        raise ApiError(404, "Không tìm thấy câu hỏi")
    if r["status"] != "waiting" or r["ai_pending"] or r["teacher_answer"]:
        raise ApiError(409, "Câu này không cần nhờ AI giải lại")
    if not ai.configured():
        raise ApiError(503, "AI chưa được bật")
    blobs = []
    for i in json.loads(r["images"] or "[]"):
        row = c.con.execute("SELECT mime, data FROM images WHERE id=?", (i,)).fetchone() if valid_img_id(i) else None
        if row:
            blobs.append((row["mime"], bytes(row["data"])))
    c.con.execute("UPDATE help_requests SET ai_pending=1, ai_error='', created_at=? WHERE id=?", (db.now(), r["id"]))   # tính lại thời gian chờ
    c.con.commit()
    threading.Thread(target=_help_run_ai, args=(r["id"], c.user["id"], blobs, r["text"], r["subject"]), daemon=True).start()
    return {"ok": True}


@route("POST", r"/api/help/(\d+)/seen", ("student",))
def r_help_seen(c):
    c.con.execute("UPDATE help_requests SET student_seen=1 WHERE id=? AND student_id=?", (int(c.p[0]), c.user["id"]))
    return {"ok": True}


@route("POST", r"/api/help/(\d+)/close", ("student",))
def r_help_close(c):
    c.con.execute("UPDATE help_requests SET status='closed', student_seen=1 WHERE id=? AND student_id=? AND status IN ('ai','answered')", (int(c.p[0]), c.user["id"]))
    return {"ok": True}


@route("DELETE", r"/api/help/(\d+)", ("student", "teacher", "admin"))
def r_help_del(c):
    if c.user["role"] == "student":
        r = c.con.execute("SELECT * FROM help_requests WHERE id=? AND student_id=?", (int(c.p[0]), c.user["id"])).fetchone()
    else:
        r = _help_for_teacher(c, int(c.p[0]))
    if not r:
        raise ApiError(404, "Không tìm thấy câu hỏi")
    c.con.execute("DELETE FROM help_requests WHERE id=?", (r["id"],))
    for i in json.loads(r["images"] or "[]"):
        if valid_img_id(i):
            drop_image_if_unused(c.con, i)
    return {"ok": True}


@route("POST", r"/api/help/(\d+)/answer", TEACHER_ROLES)
def r_help_answer(c):
    """Giáo viên của lớp (hoặc quản trị) trả lời, hoặc xác nhận lời giải của AI là đúng (approve_ai)."""
    r = _help_for_teacher(c, int(c.p[0]))
    text = str(c.body.get("text") or "").strip()[:4000]
    approve = bool(c.body.get("approve_ai"))
    if approve and not r["ai_answer"]:
        raise ApiError(400, "Câu này AI chưa có lời giải để xác nhận")
    if not text and not approve:
        raise ApiError(400, "Hãy nhập lời giải / hướng dẫn cho học sinh")
    c.con.execute("UPDATE help_requests SET status='answered', ai_pending=0, teacher_id=?, teacher_answer=?, teacher_verified=?, student_seen=0, answered_at=? WHERE id=?",
                  (c.user["id"], text, 1 if approve else 0, db.now(), r["id"]))
    audit(c.con, c.user["id"], "help_answer", f"#{r['id']}")
    return {"ok": True}


@route("POST", "/api/reports", ("student",))
def r_report_create(c):
    b = c.body
    src, sid, aid, owner, qi, q = _report_question(c, b)
    if c.con.execute("SELECT 1 FROM answer_reports WHERE student_id=? AND source=? AND source_id=? AND qi=? AND status='pending'", (c.user["id"], src, sid, qi)).fetchone():
        raise ApiError(409, "Bạn đã báo câu này rồi, đang chờ giáo viên duyệt")
    if c.con.execute("SELECT COUNT(*) n FROM answer_reports WHERE student_id=? AND status='pending'", (c.user["id"],)).fetchone()["n"] >= REPORT_MAX_PENDING:
        raise ApiError(429, f"Bạn đang có {REPORT_MAX_PENDING} báo cáo chờ duyệt, hãy đợi giáo viên xử lý bớt")
    snap = {k: q[k] for k in ("t", "q", "img", "opts", "sts", "ans") if k in q}
    note = str(b.get("note") or "").strip()[:1000]
    imgs = b.get("images") or []
    if not isinstance(imgs, list) or len(imgs) > REPORT_MAX_IMAGES or len(set(map(str, imgs))) != len(imgs):
        raise ApiError(400, f"Đính kèm tối đa {REPORT_MAX_IMAGES} ảnh")
    for i in imgs:
        if not valid_img_id(i) or not c.con.execute("SELECT 1 FROM images WHERE id=? AND owner_id=?", (i, c.user["id"])).fetchone():
            raise ApiError(400, "Ảnh đính kèm không hợp lệ")
    proposed = b.get("proposed")
    proposed = None if proposed in (None, "") else _clean_answer(snap, proposed, "Đáp án bạn đề xuất")
    if proposed is None and not note and not imgs:
        raise ApiError(400, "Hãy ghi đáp án bạn cho là đúng, lý do hoặc đính kèm ảnh")
    cur = c.con.execute("INSERT INTO answer_reports(student_id, owner_id, source, source_id, assignment_id, qi, qid, snapshot, proposed, note, images, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                        (c.user["id"], owner, src, sid, aid, qi, str(q.get("id") or ""), json.dumps(snap, ensure_ascii=False),
                         json.dumps(proposed, ensure_ascii=False) if proposed is not None else None, note, json.dumps(imgs), db.now()))
    return {"ok": True, "id": cur.lastrowid}


@route("GET", "/api/reports/mine", ("student",))
def r_report_mine(c):
    """Các báo cáo của học sinh cho một lần nộp / bài luyện tập: để hiện trạng thái ngay trong màn xem lại bài."""
    src = c.query.get("source")
    sid = int(c.query["source_id"]) if str(c.query.get("source_id") or "").isdigit() else 0
    rows = c.con.execute("SELECT id, qi, status, note, resolution, created_at, resolved_at FROM answer_reports WHERE student_id=? AND source=? AND source_id=? ORDER BY id",
                         (c.user["id"], src, sid)).fetchall()
    return {"reports": [dict(r) for r in rows]}


def _report_dict(con, r):
    st = con.execute("SELECT name, username, class_id FROM users WHERE id=?", (r["student_id"],)).fetchone()
    cl = con.execute("SELECT name FROM classes WHERE id=?", (st["class_id"],)).fetchone() if st and st["class_id"] else None
    a = con.execute("SELECT title FROM assignments WHERE id=?", (r["assignment_id"],)).fetchone() if r["assignment_id"] else None
    return {"id": r["id"], "student": st["name"] if st else "?", "username": st["username"] if st else "", "class_name": cl["name"] if cl else "",
            "source": r["source"], "title": a["title"] if a else "Tự luyện tập", "qi": r["qi"], "qid": r["qid"], "snapshot": json.loads(r["snapshot"]),
            "proposed": json.loads(r["proposed"]) if r["proposed"] is not None else None, "note": r["note"], "images": json.loads(r["images"] or "[]"),
            "status": r["status"], "created_at": r["created_at"], "resolved_at": r["resolved_at"], "resolution": r["resolution"],
            "new_ans": json.loads(r["new_ans"]) if r["new_ans"] is not None else None, "affected": json.loads(r["affected"] or "{}")}


@route("GET", "/api/reports", TEACHER_ROLES)
def r_reports(c):
    status = c.query.get("status") or "pending"
    where, args = ["1=1"], []
    if c.user["role"] != "admin":
        where.append("owner_id=?")
        args.append(c.user["id"])
    pending = c.con.execute(f"SELECT COUNT(*) n FROM answer_reports WHERE status='pending' AND {' AND '.join(where)}", args).fetchone()["n"]
    if status == "none":   # chỉ lấy số báo cáo chờ duyệt (hiện trên tab)
        return {"pending": pending, "reports": []}
    if status in ("pending", "approved", "rejected"):
        where.append("status=?")
        args.append(status)
    rows = c.con.execute(f"SELECT * FROM answer_reports WHERE {' AND '.join(where)} ORDER BY id DESC LIMIT 200", args).fetchall()
    return {"pending": pending, "reports": [_report_dict(c.con, r) for r in rows]}


def _set_key(q, snap, new) -> bool:
    """Đặt đáp án mới cho một bản sao câu hỏi (phương án trắc nghiệm có thể đã bị đảo → đối chiếu theo nội dung). False nếu không khớp."""
    if isinstance(snap.get("sts"), list):
        if not isinstance(q.get("sts"), list) or len(q["sts"]) != len(new):
            return False
        q["ans"] = list(new)
    elif snap.get("t") == "short":
        if q.get("t") != "short":
            return False
        q["ans"] = new
    else:
        if q.get("t") != "mcq":
            return False
        opts, so = q.get("opts") or [], snap.get("opts") or []
        if opts == so:
            idx = new["idx"]
        elif new["text"] and opts.count(new["text"]) == 1:
            idx = opts.index(new["text"])
        else:
            return False
        q["ans"] = idx
    q.pop("aiAns", None)   # đáp án này đã được giáo viên xác nhận
    return True


def apply_answer_fix(con, owner, qid, snap, new) -> dict:
    """Sửa đáp án của câu `qid` ở ngân hàng của giáo viên, mọi đề đã giao và mọi bài tự luyện của lớp; rồi chấm lại các bài đã nộp có câu đó."""
    out = {"bank": 0, "exams": 0, "submissions": 0, "changed": 0, "practice": 0, "practice_changed": 0, "skipped": 0}
    pat = f"%{qid}%"
    r = con.execute("SELECT data FROM bank WHERE owner_id=? AND id=?", (owner, qid)).fetchone()
    if r:
        q = json.loads(r["data"])
        if _set_key(q, snap, new):
            con.execute("UPDATE bank SET data=?, updated_at=? WHERE owner_id=? AND id=?", (json.dumps(q, ensure_ascii=False), db.now(), owner, qid))
            out["bank"] = 1
        else:
            out["skipped"] += 1
    for e in con.execute("SELECT id, variations FROM exams WHERE owner_id=? AND variations LIKE ?", (owner, pat)).fetchall():
        vs, hit = json.loads(e["variations"]), False
        for v in vs:
            for q in v.get("questions", []):
                if q.get("id") == qid:
                    if _set_key(q, snap, new):
                        hit = True
                    else:
                        out["skipped"] += 1
        if not hit:
            continue
        con.execute("UPDATE exams SET variations=? WHERE id=?", (json.dumps(vs, ensure_ascii=False), e["id"]))
        out["exams"] += 1
        for s in con.execute("SELECT s.* FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.exam_id=? AND s.submitted_at IS NOT NULL", (e["id"],)).fetchall():
            qs = vs[s["variation"]]["questions"] if s["variation"] < len(vs) else []
            if not any(q.get("id") == qid for q in qs):
                continue
            sc, mx, details = grading.grade(qs, json.loads(s["answers"] or "[]"), reveal=False)   # chấm lại đúng cách lúc nộp bài (phần tự luận do giáo viên chấm riêng)
            out["submissions"] += 1
            con.execute("UPDATE submissions SET score=?, max_score=?, details=? WHERE id=?", (sc, mx, json.dumps(details, ensure_ascii=False), s["id"]))
            sc2, mx2 = recompute_score(con, con.execute("SELECT * FROM submissions WHERE id=?", (s["id"],)).fetchone())   # cộng lại điểm giáo viên đã chấm tay (nếu có)
            if abs(sc2 - (s["score"] or 0)) > 1e-9 or mx2 != s["max_score"]:
                out["changed"] += 1
    for p in con.execute("SELECT p.* FROM practice p JOIN users u ON u.id=p.student_id JOIN classes k ON k.id=u.class_id WHERE k.owner_id=? AND p.questions LIKE ?", (owner, pat)).fetchall():
        qs, hit = json.loads(p["questions"]), False
        for q in qs:
            if q.get("id") == qid and _set_key(q, snap, new):
                hit = True
        if not hit:
            continue
        out["practice"] += 1
        if p["submitted_at"]:
            answers = json.loads(p["answers"] or "[]")
            sc, mx, details = grading.grade_points(qs, answers, reveal=True) if p["scheme"] == 1 else grading.grade(qs, answers, reveal=True)
            if abs(sc - (p["score"] or 0)) > 1e-9:
                out["practice_changed"] += 1
            con.execute("UPDATE practice SET questions=?, score=?, max_score=?, details=? WHERE id=?",
                        (json.dumps(qs, ensure_ascii=False), sc, mx, json.dumps(details, ensure_ascii=False), p["id"]))
        else:
            con.execute("UPDATE practice SET questions=? WHERE id=?", (json.dumps(qs, ensure_ascii=False), p["id"]))
    return out


def _same_answer(snap_a, a, snap_b, b) -> bool:
    """Hai đáp án (của hai báo cáo cùng một câu) có phải là một không; trắc nghiệm so theo nội dung phương án vì thứ tự A-D có thể bị đảo."""
    if isinstance(snap_a.get("sts"), list):
        return a == b
    if snap_a.get("t") == "short":
        return isinstance(a, str) and isinstance(b, str) and grading.same_short(a, b)
    if not isinstance(a, dict) or not isinstance(b, dict):
        return False
    if a.get("text") and b.get("text"):
        return a["text"] == b["text"]
    return (snap_a.get("opts") or []) == (snap_b.get("opts") or []) and a.get("idx") == b.get("idx")


@route("POST", r"/api/reports/(\d+)/resolve", TEACHER_ROLES)
def r_report_resolve(c):
    """Duyệt (đồng ý sửa đáp án) hoặc từ chối một báo cáo. Duyệt: đáp án được sửa ở ngân hàng + các đề đã giao + bài tự luyện, bài đã nộp được chấm lại."""
    r = c.con.execute("SELECT * FROM answer_reports WHERE id=?", (int(c.p[0]),)).fetchone()
    if not r or (c.user["role"] != "admin" and r["owner_id"] != c.user["id"]):
        raise ApiError(404, "Không tìm thấy báo cáo")
    if r["status"] != "pending":
        raise ApiError(409, "Báo cáo này đã được xử lý")
    b = c.body
    note = str(b.get("note") or "").strip()[:500]
    now = db.now()
    if b.get("approve") is not True:
        c.con.execute("UPDATE answer_reports SET status='rejected', resolved_by=?, resolved_at=?, resolution=? WHERE id=?", (c.user["id"], now, note or "Đáp án hiện tại là đúng", r["id"]))
        audit(c.con, c.user["id"], "report_reject", f"#{r['id']} · {r['qid']}")
        return {"ok": True, "status": "rejected"}
    snap = json.loads(r["snapshot"])
    given = b.get("answer") if b.get("answer") not in (None, "") else (json.loads(r["proposed"]) if r["proposed"] is not None else None)
    if given is None:
        raise ApiError(400, "Hãy chọn đáp án đúng để cập nhật")
    new = _clean_answer(snap, given, "Đáp án mới")
    if not r["qid"]:
        raise ApiError(400, "Câu này không có mã trong ngân hàng nên không tự sửa được")
    fx = apply_answer_fix(c.con, r["owner_id"], r["qid"], snap, new)
    c.con.execute("UPDATE answer_reports SET status='approved', resolved_by=?, resolved_at=?, resolution=?, new_ans=?, affected=? WHERE id=?",
                  (c.user["id"], now, note or "Đã sửa đáp án", json.dumps(new, ensure_ascii=False), json.dumps(fx), r["id"]))
    # báo cáo khác của cùng câu có cùng đề xuất với đáp án vừa duyệt → coi như đã giải quyết
    for o in c.con.execute("SELECT id, snapshot, proposed FROM answer_reports WHERE status='pending' AND owner_id=? AND qid=? AND id<>?", (r["owner_id"], r["qid"], r["id"])).fetchall():
        if o["proposed"] is not None and _same_answer(snap, new, json.loads(o["snapshot"]), json.loads(o["proposed"])):
            c.con.execute("UPDATE answer_reports SET status='approved', resolved_by=?, resolved_at=?, resolution=?, new_ans=?, affected='{}' WHERE id=?",
                          (c.user["id"], now, f"Đã sửa đáp án theo báo cáo #{r['id']}", json.dumps(new, ensure_ascii=False), o["id"]))
    audit(c.con, c.user["id"], "report_approve", f"#{r['id']} · {r['qid']} · chấm lại {fx['submissions']} bài ({fx['changed']} đổi điểm)")
    return {"ok": True, "status": "approved", "affected": fx}


# ---------- học sinh tự luyện tập ----------
# Giáo viên "mở" các chuyên đề trong ngân hàng của mình cho từng lớp; học sinh của lớp đó tự tạo đề từ các chuyên đề đã mở,
# làm bài và được chấm ngay (kèm đáp án, lời giải). Câu hỏi được bốc ngẫu nhiên ở máy chủ, học sinh không nhận đáp án trước khi nộp.
FIXED_OPT = re.compile(r"tất\s*cả|cả\s+[A-D]\b|các\s+đáp\s+án|không\s+có\s+đáp\s+án|đều\s+(?:đúng|sai)", re.I)
PRACTICE_TYPES = ("mcq", "tf", "short")


def bank_groups(con, owner_id, levels=None):
    """Nhóm (môn, khối, chuyên đề) trong ngân hàng của giáo viên, chỉ đếm câu có đáp án chấm được (không tính tự luận).
    Truyền dict vào `levels` để nhận thêm số câu theo mức độ: levels[nhóm][dạng] = [nhận biết, thông hiểu, vận dụng, vận dụng cao]."""
    groups = {}
    for r in con.execute("SELECT subject, grade, topic, data FROM bank WHERE owner_id=?", (owner_id,)).fetchall():
        q = json.loads(r["data"])
        if q.get("t") not in PRACTICE_TYPES or not grading.has_key(q):
            continue
        key = (r["subject"], r["grade"], r["topic"])
        g = groups.setdefault(key, {"mcq": 0, "tf": 0, "short": 0})
        g[q["t"]] += 1
        if levels is not None:
            levels.setdefault(key, {t: [0, 0, 0, 0] for t in PRACTICE_TYPES})[q["t"]][grading.question_level(q) - 1] += 1
    return groups


def open_groups(con, class_id):
    return {(r["subject"], r["grade"], r["topic"]) for r in con.execute("SELECT subject,grade,topic FROM practice_topics WHERE class_id=?", (class_id,)).fetchall()}


def group_dict(key, counts, is_open=None, levels=None):
    d = {"subject": key[0], "grade": key[1], "topic": key[2], "counts": counts, "total": sum(counts.values())}
    if levels is not None:
        d["levels"] = levels
    if is_open is not None:
        d["open"] = is_open
    return d


@route("GET", r"/api/classes/(\d+)/practice", TEACHER_ROLES)
def r_class_practice(c):
    cls = get_class(c.con, c.user, int(c.p[0]))
    opened = open_groups(c.con, cls["id"])
    groups = bank_groups(c.con, cls["owner_id"])
    return {"groups": [group_dict(k, v, k in opened) for k, v in sorted(groups.items())]}


@route("POST", r"/api/classes/(\d+)/practice", TEACHER_ROLES)
def r_class_practice_set(c):
    cls = get_class(c.con, c.user, int(c.p[0]))
    items = c.body.get("open")
    if not isinstance(items, list) or len(items) > 500:
        raise ApiError(400, "Danh sách chuyên đề không hợp lệ")
    valid = set(bank_groups(c.con, cls["owner_id"]).keys())
    c.con.execute("DELETE FROM practice_topics WHERE class_id=?", (cls["id"],))
    n = 0
    for it in items:
        key = (str(it.get("subject") or ""), str(it.get("grade") or ""), str(it.get("topic") or "")) if isinstance(it, dict) else None
        if key in valid:
            c.con.execute("INSERT OR IGNORE INTO practice_topics(class_id,subject,grade,topic) VALUES(?,?,?,?)", (cls["id"],) + key)
            n += 1
    audit(c.con, c.user["id"], "practice_topics", f"lớp {cls['name']}: mở {n} chuyên đề")
    return {"ok": True, "open": n}


def clean_matrix(m):
    """Ma trận {dạng: {mức 1–4: số câu}} đã làm sạch; None nếu rỗng hoặc không hợp lệ."""
    if not isinstance(m, dict):
        return None
    out, tot = {}, 0
    for t in PRACTICE_TYPES:
        row = m.get(t) if isinstance(m.get(t), dict) else {}
        out[t] = {str(lv): need_int(row, str(lv), 0, 50, 0) for lv in grading.LEVELS}
        tot += sum(out[t].values())
    return out if tot else None


def load_matrix(raw):
    try:
        return clean_matrix(json.loads(raw)) if raw else None
    except (ValueError, TypeError, ApiError):
        return None


@route("GET", r"/api/classes/(\d+)/matrix", TEACHER_ROLES)
def r_class_matrix(c):
    cls = get_class(c.con, c.user, int(c.p[0]))
    rows = c.con.execute("SELECT id, name, level_matrix FROM users WHERE class_id=? AND role='student' AND active=1 ORDER BY name", (cls["id"],)).fetchall()
    return {"default": load_matrix(cls["level_matrix"]),
            "students": [{"id": r["id"], "name": r["name"], "matrix": load_matrix(r["level_matrix"])} for r in rows]}


@route("POST", r"/api/classes/(\d+)/matrix", TEACHER_ROLES)
def r_class_matrix_set(c):
    """Lưu ma trận mặc định của lớp (`default`) và ma trận riêng từng học sinh (`students`: {id: ma trận | null = dùng mặc định lớp})."""
    cls = get_class(c.con, c.user, int(c.p[0]))
    b = c.body
    if "default" in b:
        c.con.execute("UPDATE classes SET level_matrix=? WHERE id=?", (json.dumps(clean_matrix(b["default"])) if clean_matrix(b["default"]) else None, cls["id"]))
    st = b.get("students")
    n = 0
    if isinstance(st, dict):
        ids = {r["id"] for r in c.con.execute("SELECT id FROM users WHERE class_id=? AND role='student'", (cls["id"],)).fetchall()}
        for k, m in st.items():
            if not str(k).isdigit() or int(k) not in ids:
                continue
            cm = clean_matrix(m)
            c.con.execute("UPDATE users SET level_matrix=? WHERE id=?", (json.dumps(cm) if cm else None, int(k)))
            n += 1
    audit(c.con, c.user["id"], "level_matrix", f"lớp {cls['name']}: mặc định + {n} học sinh")
    return {"ok": True, "students": n}


def my_class(c):
    if not c.user["class_id"]:
        raise ApiError(400, "Tài khoản của bạn chưa thuộc lớp nào — hãy báo giáo viên")
    cls = c.con.execute("SELECT * FROM classes WHERE id=?", (c.user["class_id"],)).fetchone()
    if not cls:
        raise ApiError(400, "Không tìm thấy lớp của bạn")
    return cls


@route("GET", "/api/practice/topics", ("student",))
def r_practice_topics(c):
    cls = my_class(c)
    opened = open_groups(c.con, cls["id"])
    lv = {}
    groups = bank_groups(c.con, cls["owner_id"], lv)
    me = c.con.execute("SELECT level_matrix FROM users WHERE id=?", (c.user["id"],)).fetchone()
    return {"groups": [group_dict(k, v, None, lv.get(k)) for k, v in sorted(groups.items()) if k in opened],
            "matrix": load_matrix(me and me["level_matrix"]) or load_matrix(cls["level_matrix"]),
            "rules": {"points": grading.PRACTICE_POINTS, "tf_steps": grading.TFG_SCORE, "minutes": grading.PRACTICE_MINUTES}}


def shuffle_options(q):
    """Đảo phương án A-D (trừ câu có ảnh hoặc phương án kiểu 'cả A và B', 'tất cả các đáp án')."""
    opts = q.get("opts") or []
    if q.get("t") != "mcq" or q.get("img") or q.get("photo") or len(opts) < 3 or any(FIXED_OPT.search(str(o)) for o in opts):
        return q
    idx = list(range(len(opts)))
    random.shuffle(idx)
    q = dict(q)
    q["opts"] = [opts[k] for k in idx]
    q["ans"] = idx.index(q["ans"])
    return q


@route("POST", "/api/practice/start", ("student",))
def r_practice_start(c):
    cls = my_class(c)
    b = c.body
    groups = b.get("groups")
    if not isinstance(groups, list) or not groups or len(groups) > 100:
        raise ApiError(400, "Hãy chọn ít nhất một chuyên đề")
    opened = open_groups(c.con, cls["id"])
    sel = {(str(g.get("subject") or ""), str(g.get("grade") or ""), str(g.get("topic") or "")) for g in groups if isinstance(g, dict)} & opened
    if not sel:
        raise ApiError(403, "Các chuyên đề này chưa được giáo viên mở cho lớp của bạn")
    # số câu cần lấy: ma trận {dạng: {mức: số câu}} (mức 1 nhận biết · 2 thông hiểu · 3 vận dụng); bản cũ chỉ gửi số câu theo dạng (không chia mức)
    plan = []   # (dạng, mức hoặc None, số câu)
    matrix = b.get("matrix")
    if isinstance(matrix, dict):
        for t in PRACTICE_TYPES:
            row = matrix.get(t) if isinstance(matrix.get(t), dict) else {}
            for lv in grading.LEVELS:
                plan.append((t, lv, need_int(row, str(lv), 0, 50, 0)))
    else:
        counts = b.get("counts") if isinstance(b.get("counts"), dict) else {}
        plan = [(t, None, need_int(counts, t, 0, 50, 0)) for t in PRACTICE_TYPES]
    if not 1 <= sum(n for _, _, n in plan) <= 60:
        raise ApiError(400, "Số câu mỗi đề từ 1 đến 60")
    pool = {t: [] for t in PRACTICE_TYPES}
    for r in c.con.execute("SELECT subject, grade, topic, data FROM bank WHERE owner_id=?", (cls["owner_id"],)).fetchall():
        if (r["subject"], r["grade"], r["topic"]) in sel:
            q = json.loads(r["data"])
            if q.get("t") in pool and grading.has_key(q):
                pool[q["t"]].append(q)
    TV = {"mcq": "trắc nghiệm", "tf": "đúng/sai", "short": "trả lời ngắn"}
    LVN = {1: "nhận biết", 2: "thông hiểu", 3: "vận dụng", 4: "vận dụng cao"}
    qs, short = [], []
    for t, lv, n in plan:
        if not n:
            continue
        cand = [q for q in pool[t] if lv is None or grading.question_level(q) == lv]
        pick = random.sample(cand, min(n, len(cand)))
        if len(pick) < n:
            short.append(f"{TV[t]}{' · ' + LVN[lv] if lv else ''}: có {len(pick)}/{n}")
        qs += [shuffle_options(q) for q in pick]
    if not qs:
        raise ApiError(400, "Các chuyên đề đã chọn chưa có câu hỏi phù hợp với số câu bạn yêu cầu")
    # thời gian do hệ thống tính theo số câu thực tế của từng dạng (không tin số phút do máy khách gửi)
    dur = sum(grading.PRACTICE_MINUTES[grading.practice_type(q)] for q in qs)
    topics = sorted({k[2] or "Chưa phân chuyên đề" for k in sel})
    title = "Luyện tập · " + (", ".join(topics[:3]) + (f" (+{len(topics) - 3})" if len(topics) > 3 else ""))
    cur = c.con.execute("INSERT INTO practice(student_id,title,topics,questions,duration_min,started_at,scheme) VALUES(?,?,?,?,?,?,1)",
                        (c.user["id"], title[:200], json.dumps(topics, ensure_ascii=False), json.dumps(qs, ensure_ascii=False), dur, db.now()))
    mx = round(sum(grading.PRACTICE_POINTS[grading.practice_type(q)] for q in qs), 2)
    return {"id": cur.lastrowid, "title": title, "code": "Tự luyện tập", "duration_min": dur, "remaining": dur * 60,
            "max_points": mx, "questions": [grading.sanitize_question(q) for q in qs], "note": "; ".join(short)}


def own_practice(c, pid):
    p = c.con.execute("SELECT * FROM practice WHERE id=? AND student_id=?", (pid, c.user["id"])).fetchone()
    if not p:
        raise ApiError(404, "Không tìm thấy bài luyện tập")
    return p


def lib_hides_answers(con, p):
    """Lượt làm này thuộc mục kho đề còn tồn tại và giáo viên không cho xem đáp án / lời giải."""
    if not p["lib_id"]:
        return False
    r = con.execute("SELECT show_answers FROM library WHERE id=?", (p["lib_id"],)).fetchone()
    return bool(r) and not r["show_answers"]


@route("POST", r"/api/practice/(\d+)/submit", ("student",))
def r_practice_submit(c):
    p = own_practice(c, int(c.p[0]))
    if p["submitted_at"]:
        raise ApiError(400, "Bài luyện tập này đã nộp rồi")
    answers = c.body.get("answers")
    if not isinstance(answers, list) or len(answers) > 100:
        raise ApiError(400, "Dữ liệu bài làm không hợp lệ")
    qs = json.loads(p["questions"])
    answers = normalize_answers(c.con, c.user["id"], qs, answers)
    new_scheme = p["scheme"] == 1
    sc, mx, details = grading.grade_points(qs, answers, reveal=True) if new_scheme else grading.grade(qs, answers, reveal=True)
    now = db.now()
    c.con.execute("UPDATE practice SET answers=?, score=?, max_score=?, details=?, submitted_at=? WHERE id=?",
                  (json.dumps(answers, ensure_ascii=False), sc, mx, json.dumps(details, ensure_ascii=False), now, p["id"]))
    lib = lib_hides_answers(c.con, p)
    if p["lib_id"] or p["no_bonus"]:
        bonus = None   # kho đề và "làm lại câu sai" không cộng điểm thưởng (tránh làm đi làm lại để lấy điểm)
    else:
        bonus = award_bonus(c.con, c.user, p["id"], qs, details, now)
    if lib:
        details = grading.hide_details(details)
    spent = max(0, now - p["started_at"])
    return {"score": sc, "max": mx, "score10": score10(sc, mx), "late": False, "essay": 0, "details": details,
            "pages": json.loads(p["pages"] or "[]"), "questions": [grading.sanitize_question(q) for q in qs], "bonus": bonus,
            "points": new_scheme or grading.is_weighted(qs), "spent_sec": spent, "duration_min": p["duration_min"],
            "overtime": bool(p["duration_min"]) and spent > p["duration_min"] * 60 + 15}


def practice_sessions(con, student_id):
    rows = con.execute("SELECT p.*, b.points bonus FROM practice p LEFT JOIN bonus_log b ON b.practice_id=p.id "
                       "WHERE p.student_id=? AND p.submitted_at IS NOT NULL ORDER BY p.id DESC LIMIT 100", (student_id,)).fetchall()
    out = [{"id": r["id"], "title": r["title"], "topics": json.loads(r["topics"] or "[]"), "score": r["score"], "max": r["max_score"],
            "score10": score10(r["score"], r["max_score"]), "at": r["submitted_at"], "bonus": r["bonus"] or 0,
            "points": r["scheme"] == 1, "spent_sec": max(0, r["submitted_at"] - r["started_at"]), "duration_min": r["duration_min"],
            "lib_id": r["lib_id"]} for r in rows]
    vals = [x["score10"] for x in out if x["score10"] is not None]
    return {"sessions": out, "avg": round(sum(vals) / len(vals), 2) if vals else None}


SRC_META = ("id", "src", "srcFile", "page", "keyFile", "solPage")   # nguồn câu hỏi (file import gốc, số trang) — chỉ giáo viên xem


def practice_review(p, teacher=False, con=None):
    if not p["submitted_at"]:
        raise ApiError(400, "Bài chưa nộp")
    qs = json.loads(p["questions"])
    view = (lambda q: {**grading.sanitize_question(q), **{k: q[k] for k in SRC_META if k in q}}) if teacher else grading.sanitize_question
    details = json.loads(p["details"])
    if not teacher and lib_hides_answers(con, p):
        details = grading.hide_details(details)
    return {"title": p["title"], "score": p["score"], "max": p["max_score"], "score10": score10(p["score"], p["max_score"]),
            "details": details, "pages": json.loads(p["pages"] or "[]"), "questions": [view(q) for q in qs], "answers": json.loads(p["answers"] or "[]"),
            "points": p["scheme"] == 1 or grading.is_weighted(qs), "spent_sec": max(0, p["submitted_at"] - p["started_at"]), "duration_min": p["duration_min"]}


@route("GET", "/api/practice", ("student",))
def r_practice_list(c):
    return practice_sessions(c.con, c.user["id"])


@route("GET", r"/api/practice/(\d+)", ("student",))
def r_practice_review(c):
    return practice_review(own_practice(c, int(c.p[0])), con=c.con)


# giáo viên (của lớp đó) xem kết quả tự luyện tập của học sinh
@route("GET", r"/api/students/(\d+)/practice", TEACHER_ROLES)
def r_student_practice(c):
    s = get_student(c.con, c.user, int(c.p[0]))
    return {"student": s["name"], **practice_sessions(c.con, s["id"])}


@route("GET", r"/api/students/(\d+)/practice/(\d+)", TEACHER_ROLES)
def r_student_practice_review(c):
    s = get_student(c.con, c.user, int(c.p[0]))
    p = c.con.execute("SELECT * FROM practice WHERE id=? AND student_id=?", (int(c.p[1]), s["id"])).fetchone()
    if not p:
        raise ApiError(404, "Không tìm thấy bài luyện tập")
    return {"student": s["name"], **practice_review(p, teacher=True)}


def regrade_practice(con, p, qs):
    """Chấm lại một bài tự luyện đã nộp với bộ câu hỏi `qs` (đáp án mới); trả về True nếu điểm đổi."""
    answers = json.loads(p["answers"] or "[]")
    sc, mx, details = grading.grade_points(qs, answers, reveal=True) if p["scheme"] == 1 else grading.grade(qs, answers, reveal=True)
    con.execute("UPDATE practice SET questions=?, score=?, max_score=?, details=? WHERE id=?", (json.dumps(qs, ensure_ascii=False), sc, mx, json.dumps(details, ensure_ascii=False), p["id"]))
    return abs(sc - (p["score"] or 0)) > 1e-9


@route("POST", r"/api/students/(\d+)/practice/(\d+)/fix-answer", TEACHER_ROLES)
def r_practice_fix_answer(c):
    """Giáo viên xem bài tự luyện của học sinh thấy đáp án sai → sửa luôn (giống sửa ở bài được giao): cập nhật ngân hàng, đề đã giao, các bài tự luyện có câu đó và chấm lại."""
    s = get_student(c.con, c.user, int(c.p[0]))
    p = c.con.execute("SELECT * FROM practice WHERE id=? AND student_id=?", (int(c.p[1]), s["id"])).fetchone()
    if not p or not p["submitted_at"]:
        raise ApiError(404, "Không tìm thấy bài luyện tập đã nộp")
    qs = json.loads(p["questions"])
    qi = c.body.get("qi")
    if isinstance(qi, bool) or not isinstance(qi, int) or not 0 <= qi < len(qs):
        raise ApiError(400, "Số câu không hợp lệ")
    q = qs[qi]
    if q.get("t") not in ("mcq", "tf", "short"):
        raise ApiError(400, "Câu tự luận không có đáp án để sửa")
    snap = {k: q[k] for k in ("t", "q", "img", "opts", "sts", "ans") if k in q}
    new = _clean_answer(snap, c.body.get("answer"), "Đáp án mới")
    qid, owner = str(q.get("id") or ""), _owner_of(c.con, s["class_id"]) or c.user["id"]
    fx = apply_answer_fix(c.con, owner, qid, snap, new) if qid else {"bank": 0, "exams": 0, "submissions": 0, "changed": 0, "practice": 0, "practice_changed": 0, "skipped": 0}
    fresh = c.con.execute("SELECT * FROM practice WHERE id=?", (p["id"],)).fetchone()
    cur = json.loads(fresh["questions"])
    if not _same_key(cur[qi], new):   # câu không có mã ngân hàng / bài của lớp giáo viên khác: sửa riêng trong bài này
        if not _set_key(cur[qi], snap, new):
            raise ApiError(409, "Không áp dụng được đáp án này cho câu hỏi")
        fx["practice"] += 1
        fx["practice_changed"] += 1 if regrade_practice(c.con, fresh, cur) else 0
        fresh = c.con.execute("SELECT * FROM practice WHERE id=?", (p["id"],)).fetchone()
    audit(c.con, c.user["id"], "fix_answer_practice", f"tự luyện {p['id']} · câu {qi + 1} · {fx['practice']} bài tự luyện, {fx['submissions']} bài giao chấm lại")
    return {"ok": True, "affected": fx, "score": fresh["score"], "max": fresh["max_score"], "score10": score10(fresh["score"], fresh["max_score"])}


def _same_key(q, new) -> bool:
    a = q.get("ans")
    if isinstance(new, dict):
        return a == new.get("idx")
    return a == new


def practice_stats(con, student_id):
    r = con.execute("SELECT COUNT(*) n, AVG(score*10.0/NULLIF(max_score,0)) a FROM practice WHERE student_id=? AND submitted_at IS NOT NULL", (student_id,)).fetchone()
    return {"n": r["n"], "avg": round(r["a"], 2) if r["a"] is not None else None}


# ---------- lịch sử làm bài & sổ câu sai của học sinh ----------
MISTAKE_SOURCES = ("assign", "practice", "library")
MISTAKES_MAX, HISTORY_RECENT, RETRY_MAX = 300, 200, 40
LIB_NOTE = "Giáo viên không cho xem đáp án chi tiết của đề này."


def mistake_qkey(q, source, rid, i) -> str:
    """Khóa câu hỏi: mã câu (ngân hàng / import) nếu có, không thì `<nguồn>:<mã bản ghi>:<chỉ số câu>`."""
    qid = q.get("id")
    if isinstance(qid, (str, int)) and not isinstance(qid, bool) and str(qid):
        return str(qid)[:200]
    return f"{source}:{rid}:{i}"


def scan_student_work(con, sid) -> dict:
    """Gom một lần toàn bộ bài đã nộp của học sinh (bài giao, tự luyện, kho đề): danh sách bài, số liệu từng câu, sổ câu sai đã gộp theo `qkey`.
    Chỉ đọc `exams.variations` một lần cho mỗi đề; câu hỏi đầy đủ chỉ nạp khi bài có câu sai."""
    now = db.now()
    works, mistakes = [], {}
    stats = {"questions": 0, "correct": 0, "by_type": {t: {"done": 0, "correct": 0} for t in PRACTICE_TYPES}}
    exams = {}

    def exam_vars(eid):
        if eid not in exams:
            r = con.execute("SELECT variations FROM exams WHERE id=?", (eid,)).fetchone()
            try:
                exams[eid] = json.loads(r["variations"]) if r else []
            except ValueError:
                exams[eid] = []
        return exams[eid]

    def scan(source, rid, title, at, score, mx, ref, details, get_qs, reveal, note, default_topic):
        total = wrong = 0
        qs = None
        for i, d in enumerate(details):
            sc = d.get("score") if isinstance(d, dict) else None
            if isinstance(sc, bool) or not isinstance(sc, (int, float)):
                continue   # tự luận / chưa chấm tự động
            total += 1
            ok = sc >= 1 - 1e-9
            stats["questions"] += 1
            tt = stats["by_type"].get(d.get("t"))
            if tt is not None:
                tt["done"] += 1
            if ok:
                stats["correct"] += 1
                if tt is not None:
                    tt["correct"] += 1
                continue
            if sc < 0:
                continue
            wrong += 1
            if qs is None:
                qs = get_qs()
            if i >= len(qs) or not isinstance(qs[i], dict):
                continue
            q = qs[i]
            key = mistake_qkey(q, source, rid, i)
            m = mistakes.get(key)
            if m is not None:
                m["wrong_count"] += 1
                if at < m["at"]:
                    continue   # lần sai cũ hơn: chỉ cộng số lần
            cnt = m["wrong_count"] if m else 1
            typ = grading.practice_type(q)
            topic = q.get("topic") if isinstance(q.get("topic"), str) else ""
            item = {"qkey": key, "source": source, "title": title, "at": at, "wrong_count": cnt, "type": typ, "topic": topic or default_topic or "",
                    "reveal": reveal, "question": grading.sanitize_question(q), "given": d.get("given"), "score": sc,
                    "can_retry": bool(reveal and typ in PRACTICE_TYPES), "_q": q}
            if reveal:
                item["key"], item["sol"] = q.get("ans"), q.get("sol", "")
                if q.get("solImg"):
                    item["solImg"] = q["solImg"]
                if q.get("solBad"):
                    item["solBad"] = True
            else:
                item["reveal_note"] = note
            mistakes[key] = item
        works.append({"source": source, "title": title, "at": at, "score10": score10(score, mx), "n_total": total, "n_wrong": wrong,
                      "ref": ref, "_id": rid})

    rows = con.execute("SELECT s.id, s.assignment_id, s.variation, s.score, s.max_score, s.details, s.submitted_at, a.exam_id, a.title, a.show_result, a.closed, a.due_at "
                       "FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE s.student_id=? AND s.submitted_at IS NOT NULL", (sid,)).fetchall()
    for s in rows:
        def get_qs(s=s):
            vs = exam_vars(s["exam_id"])
            return vs[s["variation"]]["questions"] if 0 <= s["variation"] < len(vs) else []
        rev = can_reveal(s, now)
        scan("assign", s["id"], s["title"], s["submitted_at"], s["score"], s["max_score"],
             {"assignment_id": s["assignment_id"], "submission_id": s["id"]}, _json_list(s["details"]), get_qs,
             rev, "" if rev else reveal_note(s), "")
    rows = con.execute("SELECT p.id, p.title, p.topics, p.score, p.max_score, p.details, p.submitted_at, p.lib_id, l.id lid, l.show_answers "
                       "FROM practice p LEFT JOIN library l ON l.id=p.lib_id WHERE p.student_id=? AND p.submitted_at IS NOT NULL", (sid,)).fetchall()
    for p in rows:
        def get_qs(p=p):
            r = con.execute("SELECT questions FROM practice WHERE id=?", (p["id"],)).fetchone()
            return _json_list(r["questions"]) if r else []
        hide = bool(p["lib_id"]) and p["lid"] is not None and not p["show_answers"]   # mục kho đề đã xóa thì hiện đáp án
        topics = _json_list(p["topics"])
        scan("library" if p["lib_id"] else "practice", p["id"], p["title"], p["submitted_at"], p["score"], p["max_score"], {"practice_id": p["id"]},
             _json_list(p["details"]), get_qs, not hide, LIB_NOTE if hide else "",
             (topics[0] if len(topics) == 1 and isinstance(topics[0], str) and not p["lib_id"] else ""))
    marked = {r["qkey"] for r in con.execute("SELECT qkey FROM mistake_marks WHERE student_id=?", (sid,)).fetchall()}
    items = sorted(mistakes.values(), key=lambda m: -m["at"])
    for m in items:
        m["_resolved"] = m["qkey"] in marked
    works.sort(key=lambda w: (-w["at"], -w["_id"]))
    return {"works": works, "stats": stats, "mistakes": items}


def _json_list(v) -> list:
    try:
        r = json.loads(v or "[]")
    except ValueError:
        return []
    return r if isinstance(r, list) else []


def collect_mistakes(con, student_id) -> list:
    """Sổ câu sai của học sinh (mới sai nhất trước), mỗi `qkey` một mục; mục có `_q` (câu đầy đủ) và `_resolved` dùng nội bộ."""
    return scan_student_work(con, student_id)["mistakes"]


def public_mistake(m) -> dict:
    return {k: v for k, v in m.items() if not k.startswith("_")}


@route("GET", "/api/me/history", ("student",))
def r_me_history(c):
    w = scan_student_work(c.con, c.user["id"])
    st, works = w["stats"], w["works"]
    vals = [x["score10"] for x in works if x["score10"] is not None]
    open_n = sum(1 for m in w["mistakes"] if not m["_resolved"])
    return {"summary": {"works": len(works), "avg10": round(sum(vals) / len(vals), 2) if vals else None,
                        "questions": st["questions"], "correct": st["correct"],
                        "correct_rate": round(st["correct"] * 100 / st["questions"], 1) if st["questions"] else None,
                        "mistakes_open": open_n, "mistakes_resolved": len(w["mistakes"]) - open_n, "by_type": st["by_type"]},
            "recent": [{k: v for k, v in x.items() if k != "_id"} for x in works[:HISTORY_RECENT]]}


@route("GET", "/api/me/mistakes", ("student",))
def r_me_mistakes(c):
    src, typ, res = c.query.get("source") or "", c.query.get("type") or "", c.query.get("resolved") or "0"
    if src and src not in MISTAKE_SOURCES:
        raise ApiError(400, "Nguồn không hợp lệ")
    if typ and typ not in PRACTICE_TYPES:
        raise ApiError(400, "Dạng câu không hợp lệ")
    if res not in ("0", "1"):
        raise ApiError(400, "Tham số “resolved” chỉ nhận 0 hoặc 1")
    base = [m for m in collect_mistakes(c.con, c.user["id"]) if m["_resolved"] == (res == "1")]
    items = [m for m in base if (not src or m["source"] == src) and (not typ or m["type"] == typ)]
    return {"items": [public_mistake(m) for m in items[:MISTAKES_MAX]],
            "types": [t for t in PRACTICE_TYPES if any(m["type"] == t for m in base)],
            "sources": [s for s in MISTAKE_SOURCES if any(m["source"] == s for m in base)]}


@route("POST", "/api/me/mistakes/resolve", ("student",))
def r_me_mistake_resolve(c):
    qkey = need_str(c.body, "qkey", 200)
    flag = c.body.get("resolved")
    if not isinstance(flag, bool):
        raise ApiError(400, "Trường “resolved” phải là true hoặc false")
    if qkey not in {m["qkey"] for m in collect_mistakes(c.con, c.user["id"])}:
        raise ApiError(404, "Không tìm thấy câu này trong sổ câu sai của bạn")
    if flag:
        c.con.execute("INSERT OR REPLACE INTO mistake_marks(student_id,qkey,resolved_at) VALUES(?,?,?)", (c.user["id"], qkey, db.now()))
    else:
        c.con.execute("DELETE FROM mistake_marks WHERE student_id=? AND qkey=?", (c.user["id"], qkey))
    return {"ok": True, "qkey": qkey, "resolved": flag}


@route("POST", "/api/me/mistakes/practice", ("student",))
def r_me_mistakes_practice(c):
    keys = c.body.get("qkeys")
    if not isinstance(keys, list) or not 1 <= len(keys) <= RETRY_MAX or not all(isinstance(k, str) and 0 < len(k) <= 200 for k in keys):
        raise ApiError(400, f"Hãy chọn từ 1 đến {RETRY_MAX} câu để làm lại")
    by = {m["qkey"]: m for m in collect_mistakes(c.con, c.user["id"])}
    picked = [by[k] for k in dict.fromkeys(keys) if k in by and by[k]["can_retry"] and not by[k]["_q"].get("photo")]   # câu chưa được xem đáp án bị bỏ qua (chấm sẽ làm lộ đáp án)
    if not picked:
        raise ApiError(400, "Không có câu nào được phép làm lại (có thể giáo viên chưa cho xem đáp án của các câu đã chọn)")
    qs = [shuffle_options(m["_q"]) for m in picked]
    dur = sum(grading.PRACTICE_MINUTES[grading.practice_type(q)] for q in qs)
    title = "Làm lại câu sai"
    cur = c.con.execute("INSERT INTO practice(student_id,title,topics,questions,duration_min,started_at,scheme,no_bonus) VALUES(?,?,?,?,?,?,1,1)",
                        (c.user["id"], title, "[]", json.dumps(qs, ensure_ascii=False), dur, db.now()))
    mx = round(sum(grading.PRACTICE_POINTS[grading.practice_type(q)] for q in qs), 2)
    note = f"Đã bỏ qua {len(set(keys)) - len(picked)} câu không được phép làm lại." if len(set(keys)) > len(picked) else ""
    return {"id": cur.lastrowid, "title": title, "code": "Làm lại câu sai", "duration_min": dur, "remaining": dur * 60,
            "max_points": mx, "questions": [grading.sanitize_question(q) for q in qs], "note": note}


# ---------- kho đề: đề cố định giáo viên mở cho lớp tự luyện (lượt làm lưu trong bảng practice với lib_id) ----------
def need_ts(body, key):
    """Mốc thời gian (epoch giây); thiếu / rỗng / 0 / null = không hẹn."""
    v = body.get(key)
    if v is None or v == "" or v == 0:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0 or v > 4102444800:
        raise ApiError(400, f"Trường “{key}” không phải mốc thời gian hợp lệ")
    return int(v)


def get_lib(con, user, lid):
    r = con.execute("SELECT * FROM library WHERE id=?", (lid,)).fetchone()
    if not r or (user["role"] != "admin" and r["owner_id"] != user["id"]):
        raise ApiError(404, "Không tìm thấy đề trong kho")
    return r


def lib_grade(body, key="grade"):
    g = need_str(body, key, 4, False)
    if g and g not in ("6", "7", "8", "9", "10", "11", "12"):
        raise ApiError(400, "Khối phải từ 6 đến 12")
    return g


def lib_class_ids(con, user, body):
    ids = body.get("class_ids")
    if not isinstance(ids, list) or len(ids) > 100:
        raise ApiError(400, "Hãy chọn các lớp được xem đề")
    out = []
    for i in ids:
        if isinstance(i, bool) or not isinstance(i, int):
            raise ApiError(400, "Mã lớp không hợp lệ")
        get_class(con, user, i)
        if i not in out:
            out.append(i)
    return out


def lib_counts(variations_json):
    try:
        vs = json.loads(variations_json or "[]")
        return (len(vs[0]["questions"]) if vs else 0), len(vs)
    except (ValueError, KeyError, TypeError, IndexError):
        return 0, 0


def lib_set_classes(con, lid, ids):
    con.execute("DELETE FROM library_classes WHERE lib_id=?", (lid,))
    for i in ids:
        con.execute("INSERT OR IGNORE INTO library_classes(lib_id,class_id) VALUES(?,?)", (lid, i))


@route("GET", "/api/library", TEACHER_ROLES)
def r_library_list(c):
    u, con = c.user, c.con
    rows = con.execute("SELECT l.*, e.variations FROM library l LEFT JOIN exams e ON e.id=l.exam_id" +
                       ("" if u["role"] == "admin" else " WHERE l.owner_id=?") + " ORDER BY l.id DESC",
                       () if u["role"] == "admin" else (u["id"],)).fetchall()
    out = []
    for l in rows:
        cls = con.execute("SELECT k.id, k.name FROM library_classes lc JOIN classes k ON k.id=lc.class_id WHERE lc.lib_id=? ORDER BY k.name", (l["id"],)).fetchall()
        st = con.execute("SELECT COUNT(*) n, COUNT(DISTINCT student_id) s FROM practice WHERE lib_id=? AND submitted_at IS NOT NULL", (l["id"],)).fetchone()
        nq, nv = lib_counts(l["variations"])
        out.append({"id": l["id"], "title": l["title"], "grade": l["grade"], "section": l["section"], "duration_min": l["duration_min"],
                    "open_at": l["open_at"], "close_at": l["close_at"], "show_answers": l["show_answers"], "leaderboard": l["leaderboard"], "hidden": l["hidden"],
                    "n_questions": nq, "n_variations": nv, "class_ids": [k["id"] for k in cls], "classes": [{"id": k["id"], "name": k["name"]} for k in cls],
                    "attempts": st["n"], "students": st["s"], "created_at": l["created_at"]})
    return {"items": out}


@route("GET", "/api/library/exams", TEACHER_ROLES)
def r_library_exams(c):
    u = c.user
    rows = c.con.execute("SELECT id, title, variations, created_at FROM exams" + ("" if u["role"] == "admin" else " WHERE owner_id=?") +
                         " ORDER BY id DESC LIMIT 200", () if u["role"] == "admin" else (u["id"],)).fetchall()
    out = []
    for e in rows:
        nq, nv = lib_counts(e["variations"])
        out.append({"id": e["id"], "title": e["title"], "n_questions": nq, "n_variations": nv, "created_at": e["created_at"]})
    return {"exams": out}


@route("POST", "/api/library", TEACHER_ROLES)
def r_library_new(c):
    b, con = c.body, c.con
    title = need_str(b, "title", 150)
    grade = lib_grade(b)
    section = need_str(b, "section", 80, False)
    dur = need_int(b, "duration_min", 0, 300, 0)
    open_at, close_at = need_ts(b, "open_at"), need_ts(b, "close_at")
    if open_at and close_at and close_at <= open_at:
        raise ApiError(400, "Giờ đóng phải sau giờ mở")
    show = 0 if b.get("show_answers") in (False, 0) and b.get("show_answers") is not None else 1
    ids = lib_class_ids(con, c.user, b)
    if b.get("exam_id") is not None:
        eid = b["exam_id"]
        if isinstance(eid, bool) or not isinstance(eid, int):
            raise ApiError(400, "Mã đề không hợp lệ")
        e = con.execute("SELECT id, owner_id FROM exams WHERE id=?", (eid,)).fetchone()
        if not e or (c.user["role"] != "admin" and e["owner_id"] != c.user["id"]):
            raise ApiError(404, "Không tìm thấy đề")
    else:
        ex = b.get("exam")
        if not isinstance(ex, dict):
            raise ApiError(400, "Thiếu đề: gửi “exam” hoặc “exam_id”")
        vs = check_variations(ex.get("variations"))
        eid = con.execute("INSERT INTO exams(owner_id,title,subject,grade,topic,variations,created_at) VALUES(?,?,?,?,?,?,?)",
                          (c.user["id"], title, str(ex.get("subject") or "")[:60], str(ex.get("grade") or "")[:4], str(ex.get("topic") or "")[:200],
                           json.dumps(vs, ensure_ascii=False), db.now())).lastrowid
    lb = 0 if b.get("leaderboard") in (False, 0) and b.get("leaderboard") is not None else 1
    lid = con.execute("INSERT INTO library(owner_id,exam_id,title,grade,section,duration_min,open_at,close_at,show_answers,leaderboard,hidden,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,0,?)",
                      (c.user["id"], eid, title, grade, section, dur, open_at, close_at, show, lb, db.now())).lastrowid
    lib_set_classes(con, lid, ids)
    audit(con, c.user["id"], "library_new", f"{title} → {len(ids)} lớp")
    return {"id": lid}


@route("GET", r"/api/library/(\d+)", TEACHER_ROLES)
def r_library_get(c):
    """Giáo viên xem nội dung đề trong kho (mọi mã đề, kèm đáp án và lời giải)."""
    l = get_lib(c.con, c.user, int(c.p[0]))
    e = c.con.execute("SELECT title, subject, grade, topic, variations FROM exams WHERE id=?", (l["exam_id"],)).fetchone()
    if not e:
        raise ApiError(404, "Không tìm thấy nội dung đề")
    return {"item": {"id": l["id"], "title": l["title"], "grade": l["grade"], "section": l["section"], "duration_min": l["duration_min"]},
            "exam": {"title": e["title"], "subject": e["subject"], "grade": e["grade"], "topic": e["topic"], "variations": json.loads(e["variations"])}}


@route("PATCH", r"/api/library/(\d+)", TEACHER_ROLES)
def r_library_patch(c):
    l, b, con = get_lib(c.con, c.user, int(c.p[0])), c.body, c.con
    sets = {}
    if "title" in b:
        sets["title"] = need_str(b, "title", 150)
    if "grade" in b:
        sets["grade"] = lib_grade(b)
    if "section" in b:
        sets["section"] = need_str(b, "section", 80, False)
    if "duration_min" in b:
        sets["duration_min"] = need_int(b, "duration_min", 0, 300)
    for k in ("open_at", "close_at"):
        if k in b:
            sets[k] = need_ts(b, k)
    for k in ("show_answers", "hidden", "leaderboard"):
        if k in b:
            if not isinstance(b[k], (bool, int)) or b[k] not in (0, 1):
                raise ApiError(400, f"Trường “{k}” không hợp lệ")
            sets[k] = int(b[k])
    o, cl = sets.get("open_at", l["open_at"]), sets.get("close_at", l["close_at"])
    if o and cl and cl <= o:
        raise ApiError(400, "Giờ đóng phải sau giờ mở")
    ids = lib_class_ids(con, c.user, b) if "class_ids" in b else None
    if sets:
        con.execute("UPDATE library SET " + ",".join(f"{k}=?" for k in sets) + " WHERE id=?", (*sets.values(), l["id"]))
    if ids is not None:
        lib_set_classes(con, l["id"], ids)
    audit(con, c.user["id"], "library_edit", f"{sets.get('title', l['title'])} (#{l['id']})")
    return {"ok": True}


@route("DELETE", r"/api/library/(\d+)", TEACHER_ROLES)
def r_library_delete(c):
    l = get_lib(c.con, c.user, int(c.p[0]))
    c.con.execute("DELETE FROM library_classes WHERE lib_id=?", (l["id"],))
    c.con.execute("DELETE FROM library WHERE id=?", (l["id"],))   # các lượt practice cũ giữ nguyên (đã lưu bản sao câu hỏi)
    audit(c.con, c.user["id"], "library_delete", f"{l['title']} (#{l['id']})")
    return {"ok": True}


@route("GET", r"/api/library/(\d+)/results", TEACHER_ROLES)
def r_library_results(c):
    l, con = get_lib(c.con, c.user, int(c.p[0])), c.con
    studs = con.execute("SELECT u.id, u.name, u.username, k.name cname FROM users u JOIN classes k ON k.id=u.class_id "
                        "WHERE u.role='student' AND u.active=1 AND u.class_id IN (SELECT class_id FROM library_classes WHERE lib_id=?) "
                        "ORDER BY k.name, u.name", (l["id"],)).fetchall()
    by = {}
    for p in con.execute("SELECT id, student_id, score, max_score, submitted_at FROM practice WHERE lib_id=? AND submitted_at IS NOT NULL ORDER BY id DESC", (l["id"],)).fetchall():
        by.setdefault(p["student_id"], []).append(p)
    rk = {x["student_id"]: x for x in lib_ranking(con, l)}
    rows = []
    for s in studs:
        ps = by.get(s["id"], [])
        sc = [score10(p["score"], p["max_score"]) for p in ps]
        sc = [x for x in sc if x is not None]
        x = rk.get(s["id"])
        rows.append({"student_id": s["id"], "name": s["name"], "username": s["username"], "class_name": s["cname"], "attempts": len(ps),
                     "best10": max(sc) if sc else None, "last10": score10(ps[0]["score"], ps[0]["max_score"]) if ps else None,
                     "last_at": ps[0]["submitted_at"] if ps else None, "practice_ids": [p["id"] for p in ps],
                     "rank": x["rank"] if x else None, "best_spent_sec": x["spent_sec"] if x else None})
    rows.sort(key=lambda r: (r["rank"] is None, r["rank"] or 0, r["class_name"], r["name"]))
    return {"title": l["title"], "rows": rows}


def lib_ranking(con, l):
    """Xếp hạng học sinh đang hoạt động của các lớp gắn với đề: mỗi em lấy lượt điểm cao nhất (bằng điểm thì lượt nhanh nhất).
    Điểm giảm dần, thời gian tăng dần, rồi giờ nộp tăng dần; hạng kiểu thi đấu (1, 2, 2, 4)."""
    studs = con.execute("SELECT u.id, u.name, k.name cname FROM users u JOIN classes k ON k.id=u.class_id "
                        "WHERE u.role='student' AND u.active=1 AND u.class_id IN (SELECT class_id FROM library_classes WHERE lib_id=?)",
                        (l["id"],)).fetchall()
    info = {s["id"]: s for s in studs}
    best = {}
    n = {}
    for p in con.execute("SELECT id, student_id, score, max_score, started_at, submitted_at FROM practice "
                         "WHERE lib_id=? AND submitted_at IS NOT NULL", (l["id"],)).fetchall():
        if p["student_id"] not in info:
            continue
        n[p["student_id"]] = n.get(p["student_id"], 0) + 1
        s10 = score10(p["score"], p["max_score"])
        if s10 is None:
            continue
        spent = max(0, p["submitted_at"] - (p["started_at"] or p["submitted_at"]))
        key = (-s10, spent, p["submitted_at"])
        if p["student_id"] not in best or key < best[p["student_id"]][0]:
            best[p["student_id"]] = (key, s10, spent, p["id"])
    order = sorted(best.items(), key=lambda kv: (kv[1][0], info[kv[0]]["cname"], info[kv[0]]["name"]))
    out, prev, rank = [], None, 0
    for i, (sid, (key, s10, spent, pid)) in enumerate(order):
        if prev != (key[0], key[1]):
            rank = i + 1
            prev = (key[0], key[1])
        out.append({"student_id": sid, "name": info[sid]["name"], "class_name": info[sid]["cname"], "best10": s10,
                    "spent_sec": spent, "attempts": n.get(sid, 0), "rank": rank, "practice_id": pid})
    return out


_LB_KEY = secrets.token_bytes(32)   # khóa ngẫu nhiên theo lần chạy máy chủ; khóa xem bài đổi sau khi khởi động lại


def lb_key(lid, pid):
    """Mã không đoán được cho lượt tốt nhất trên bảng xếp hạng (không lộ id học sinh / id lượt làm thật)."""
    return hmac.new(_LB_KEY, f"{lid}:{pid}".encode(), "sha256").hexdigest()[:24]


def lb_can_view(con, l, student_id):
    """Được xem bài của bạn khi bảng bật, đề cho xem đáp án và chính mình đã nộp ít nhất một lượt."""
    if not l["leaderboard"] or not l["show_answers"]:
        return False
    return con.execute("SELECT 1 FROM practice WHERE lib_id=? AND student_id=? AND submitted_at IS NOT NULL LIMIT 1",
                       (l["id"], student_id)).fetchone() is not None


def lib_status(l, now):
    if l["open_at"] and now < l["open_at"]:
        return "soon"
    if l["close_at"] and now >= l["close_at"]:
        return "closed"
    return "open"


def my_lib(c, lid):
    """Mục kho đề mà học sinh được làm; 403 nếu không thuộc lớp của mình hoặc đang ẩn."""
    cls = my_class(c)
    l = c.con.execute("SELECT l.*, e.variations FROM library l JOIN library_classes lc ON lc.lib_id=l.id AND lc.class_id=? "
                      "LEFT JOIN exams e ON e.id=l.exam_id WHERE l.id=?", (cls["id"], lid)).fetchone()
    if not l or l["hidden"]:
        raise ApiError(403, "Đề này không dành cho lớp của bạn")
    return l


@route("GET", "/api/library/my", ("student",))
def r_library_my(c):
    cls = my_class(c)
    now = db.now()
    rows = c.con.execute("SELECT l.*, e.variations FROM library l JOIN library_classes lc ON lc.lib_id=l.id AND lc.class_id=? "
                         "LEFT JOIN exams e ON e.id=l.exam_id WHERE l.hidden=0 ORDER BY l.section, l.id DESC", (cls["id"],)).fetchall()
    items, grades = [], set()
    for l in rows:
        ps = c.con.execute("SELECT id, score, max_score FROM practice WHERE lib_id=? AND student_id=? AND submitted_at IS NOT NULL ORDER BY id DESC", (l["id"], c.user["id"])).fetchall()
        sc = [x for x in (score10(p["score"], p["max_score"]) for p in ps) if x is not None]
        if l["grade"]:
            grades.add(l["grade"])
        lb = bool(l["leaderboard"])
        my_rank, ranked = None, 0
        if lb:
            rk = lib_ranking(c.con, l)
            ranked = len(rk)
            my_rank = next((x["rank"] for x in rk if x["student_id"] == c.user["id"]), None)
        items.append({"id": l["id"], "title": l["title"], "grade": l["grade"], "section": l["section"], "n_questions": lib_counts(l["variations"])[0],
                      "duration_min": l["duration_min"], "status": lib_status(l, now), "open_at": l["open_at"], "close_at": l["close_at"],
                      "attempts": len(ps), "best10": max(sc) if sc else None, "last_id": ps[0]["id"] if ps else None,
                      "leaderboard": lb, "my_rank": my_rank, "ranked": ranked, "can_view": lb and bool(l["show_answers"])})
    return {"grades": sorted(grades, key=int), "items": items}


@route("GET", r"/api/library/(\d+)/leaderboard", ("student",))
def r_library_leaderboard(c):
    l = my_lib(c, int(c.p[0]))
    if not l["leaderboard"]:
        return {"title": l["title"], "enabled": False}
    rk = lib_ranking(c.con, l)

    can = l["show_answers"] and True or False
    done = lb_can_view(c.con, l, c.user["id"])

    def pub(x):   # chỉ họ tên và lớp; không lộ username hay mã học sinh
        d = {"rank": x["rank"], "name": x["name"], "class_name": x["class_name"], "best10": x["best10"],
             "spent_sec": x["spent_sec"], "attempts": x["attempts"], "me": x["student_id"] == c.user["id"]}
        if done:
            d["key"] = lb_key(l["id"], x["practice_id"])
        return d
    rows = [pub(x) for x in rk[:50]]
    me = next((pub(x) for x in rk[50:] if x["student_id"] == c.user["id"]), None)
    return {"title": l["title"], "enabled": True, "ranked": len(rk), "rows": rows, "me": me,
            "can_view": bool(can), "viewable": done}


@route("GET", r"/api/library/(\d+)/leaderboard/([0-9a-f]{24})", ("student",))
def r_library_leaderboard_view(c):
    l = my_lib(c, int(c.p[0]))
    if not l["leaderboard"] or not l["show_answers"]:
        raise ApiError(403, "Đề này không cho xem bài của bạn khác")
    if not lb_can_view(c.con, l, c.user["id"]):
        raise ApiError(403, "Hãy làm đề này ít nhất một lần để xem bài của bạn khác")
    x = next((x for x in lib_ranking(c.con, l) if hmac.compare_digest(lb_key(l["id"], x["practice_id"]), c.p[1])), None)
    if not x:
        raise ApiError(404, "Không tìm thấy bài làm")
    p = c.con.execute("SELECT * FROM practice WHERE id=?", (x["practice_id"],)).fetchone()
    return {**practice_review(p, con=c.con), "name": x["name"], "class_name": x["class_name"]}


@route("POST", r"/api/library/(\d+)/start", ("student",))
def r_library_start(c):
    l = my_lib(c, int(c.p[0]))
    st = lib_status(l, db.now())
    if st == "soon":
        raise ApiError(400, "Đề này chưa đến giờ mở")
    if st == "closed":
        raise ApiError(400, "Đề này đã đóng")
    try:
        vs = json.loads(l["variations"] or "[]")
    except ValueError:
        vs = []
    if not vs:
        raise ApiError(400, "Đề này chưa có câu hỏi")
    v = random.choice(vs)
    qs = v["questions"]
    code = str(v.get("code") or "Kho đề")
    dur = l["duration_min"]
    now = db.now()
    pages = var_pages(v)
    cur = c.con.execute("INSERT INTO practice(student_id,title,topics,questions,duration_min,started_at,scheme,lib_id,pages) VALUES(?,?,?,?,?,?,0,?,?)",
                        (c.user["id"], l["title"][:200], "[]", json.dumps(qs, ensure_ascii=False), dur, now, l["id"], json.dumps(pages)))
    return {"id": cur.lastrowid, "title": l["title"], "code": code, "duration_min": dur, "remaining": dur * 60, "pages": pages,
            "questions": [grading.sanitize_question(q) for q in qs]}


# ---------- đề từ ảnh: giáo viên / học sinh chụp đề giấy; đề chỉ gồm ảnh + phiếu trả lời, giáo viên điền đáp án rồi công bố ----------
# Câu chưa có đáp án thì không có trường "ans" → grading.has_key = False → không chấm và không tính vào điểm tối đa (giống câu tự luận).
PHOTO_PARTS = ("mcq", "tf", "short", "essay")
PHOTO_DEFAULT_LAYOUT = {"mcq": 12, "tf": 4, "short": 6, "essay": 0}
PHOTO_MAX_Q, PHOTO_MAX_TF, PHOTO_MAX_PAGES, PHOTO_STUDENT_PENDING = 120, 40, 30, 10


def photo_layout(raw, base=None) -> dict:
    out = dict(base or PHOTO_DEFAULT_LAYOUT)
    if raw is None:
        return out
    if not isinstance(raw, dict):
        raise ApiError(400, "Số câu từng phần không hợp lệ")
    for k in PHOTO_PARTS:
        if k in raw:
            v = raw[k]
            if isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= PHOTO_MAX_Q:
                raise ApiError(400, f"Số câu phần “{k}” phải là số nguyên từ 0 đến {PHOTO_MAX_Q}")
            out[k] = v
    if out["tf"] > PHOTO_MAX_TF:
        raise ApiError(400, f"Phần đúng/sai tối đa {PHOTO_MAX_TF} câu")
    if not 1 <= sum(out.values()) <= PHOTO_MAX_Q:
        raise ApiError(400, f"Đề cần từ 1 đến {PHOTO_MAX_Q} câu")
    return out


def photo_qids(pid, layout) -> list:
    """[(mã câu, dạng)] đánh số liên tục qua các phần: ph<id>_<k>."""
    out, k = [], 0
    for t in PHOTO_PARTS:
        for _ in range(layout[t]):
            k += 1
            out.append((f"ph{pid}_{k}", t))
    return out


def photo_fit_keys(keys, layout, pid) -> dict:
    """Đưa khóa đáp án đã lưu về đúng kích thước layout (cắt bớt / thêm ô trống)."""
    keys = keys if isinstance(keys, dict) else {}

    def fit(lst, n, blank):
        lst = lst if isinstance(lst, list) else []
        return [lst[i] if i < len(lst) else blank() for i in range(n)]
    ids = {q for q, _ in photo_qids(pid, layout)}
    sol = keys.get("sol") if isinstance(keys.get("sol"), dict) else {}
    return {"mcq": fit(keys.get("mcq"), layout["mcq"], lambda: None),
            "tf": [x if isinstance(x, list) and len(x) == 4 else [None] * 4 for x in fit(keys.get("tf"), layout["tf"], lambda: [None] * 4)],
            "short": fit(keys.get("short"), layout["short"], lambda: None),
            "sol": {k: v for k, v in sol.items() if k in ids and isinstance(v, str) and v}}


def photo_merge_keys(old, raw, layout, pid) -> dict:
    """Ghép khóa đáp án mới (chỉ các phần có gửi) vào khóa cũ; kiểm tra chặt theo kích thước layout."""
    keys = photo_fit_keys(old, layout, pid)
    if not isinstance(raw, dict):
        raise ApiError(400, "Đáp án không hợp lệ")
    if "mcq" in raw:
        m = raw["mcq"]
        if not isinstance(m, list) or len(m) != layout["mcq"] or any(x is not None and (isinstance(x, bool) or not isinstance(x, int) or not 0 <= x <= 3) for x in m):
            raise ApiError(400, f"Đáp án trắc nghiệm phải đủ {layout['mcq']} câu, mỗi câu là A–D hoặc để trống")
        keys["mcq"] = list(m)
    if "tf" in raw:
        t = raw["tf"]
        if not isinstance(t, list) or len(t) != layout["tf"] or any(
                not isinstance(r, list) or len(r) != 4 or any(x is not None and (isinstance(x, bool) or x not in (0, 1)) for x in r) for r in t):
            raise ApiError(400, f"Đáp án đúng/sai phải đủ {layout['tf']} câu, mỗi câu 4 ý Đúng, Sai hoặc để trống")
        keys["tf"] = [list(r) for r in t]
    if "short" in raw:
        s = raw["short"]
        if not isinstance(s, list) or len(s) != layout["short"] or any(x is not None and not isinstance(x, str) for x in s):
            raise ApiError(400, f"Đáp án trả lời ngắn phải đủ {layout['short']} câu")
        out = []
        for x in s:
            x = (x or "").strip()
            if len(x) > 40:
                raise ApiError(400, "Đáp án trả lời ngắn tối đa 40 ký tự")
            out.append(x or None)
        keys["short"] = out
    if "sol" in raw:
        sol = raw["sol"]
        if not isinstance(sol, dict):
            raise ApiError(400, "Lời giải không hợp lệ")
        ids = {q for q, _ in photo_qids(pid, layout)}
        clean = {}
        for k, v in sol.items():
            if k not in ids:
                raise ApiError(400, "Lời giải gắn với câu không có trong đề")
            if v is None or v == "":
                continue
            if not isinstance(v, str) or len(v) > 2000:
                raise ApiError(400, "Lời giải tối đa 2000 ký tự")
            clean[k] = v
        keys["sol"] = clean
    return keys


def photo_fit_qimgs(raw, layout) -> list:
    """Đưa danh sách ảnh câu về đúng số câu của layout (cắt bớt / thêm null); phần tử không hợp lệ thành null."""
    raw = raw if isinstance(raw, list) else []
    return [raw[i] if i < len(raw) and valid_img_id(raw[i]) else None for i in range(sum(layout.values()))]


def photo_variation(row) -> dict:
    """Dựng mã đề từ một dòng photo_exams: câu không có chữ đề (photo:1), có đáp án / lời giải khi giáo viên đã điền; có ảnh câu nếu đã cắt."""
    layout, keys = json.loads(row["layout"]), photo_fit_keys(json.loads(row["keys"] or "{}"), json.loads(row["layout"]), row["id"])
    qimgs = photo_fit_qimgs(json.loads(row["qimgs"] or "[]"), layout)
    qs, idx = [], {t: 0 for t in PHOTO_PARTS}
    for n, (qid, t) in enumerate(photo_qids(row["id"], layout)):
        i = idx[t]
        idx[t] += 1
        q = {"id": qid, "t": t, "q": "", "photo": 1}
        if qimgs[n]:
            q["img"] = qimgs[n]
        if t == "mcq":
            q["opts"] = ["A", "B", "C", "D"]
            if keys["mcq"][i] is not None:
                q["ans"] = keys["mcq"][i]
        elif t == "tf":
            q["sts"] = ["a)", "b)", "c)", "d)"]
            if all(x in (0, 1) for x in keys["tf"][i]):
                q["ans"] = list(keys["tf"][i])
        elif t == "short" and keys["short"][i]:
            q["ans"] = keys["short"][i]
        if t != "essay" and keys["sol"].get(qid):
            q["sol"] = clean_html(keys["sol"][qid])
        qs.append(q)
    return {"code": "Đề ảnh", "name": row["title"][:60], "desc": "", "pages": json.loads(row["pages"] or "[]"), "questions": qs}


def photo_marker(pid) -> str:
    return f'%"ph{pid}\\_1"%'   # mã câu đầu tiên của đề luôn có trong mọi bản sao (LIKE … ESCAPE '\')


def photo_pages(con, raw, allowed):
    """Danh sách trang ảnh hợp lệ: 1–30 mã ảnh do những người trong `allowed` tải lên."""
    if not isinstance(raw, list) or not 1 <= len(raw) <= PHOTO_MAX_PAGES:
        raise ApiError(400, f"Đề cần từ 1 đến {PHOTO_MAX_PAGES} trang ảnh")
    out = []
    for x in raw:
        if not valid_img_id(x):
            raise ApiError(400, "Có trang ảnh không hợp lệ")
        r = con.execute("SELECT owner_id FROM images WHERE id=?", (x,)).fetchone()
        if not r or r["owner_id"] not in allowed:
            raise ApiError(400, "Có trang ảnh không hợp lệ hoặc không phải ảnh do bạn tải lên")
        if x not in out:
            out.append(x)
    return out


def photo_copies(con, pid) -> list:
    """Mọi dòng exams chứa đề ảnh này (đề đưa vào kho, bài đã giao)."""
    return con.execute("SELECT id, variations FROM exams WHERE variations LIKE ? ESCAPE '\\'", (photo_marker(pid),)).fetchall()


def photo_usage(con, pid):
    """(mã các exams chứa đề, số lượt nộp bài giao, số lượt làm trong kho / tự luyện)."""
    eids = [e["id"] for e in photo_copies(con, pid)]
    subs = con.execute(f"SELECT COUNT(*) n FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.exam_id IN ({','.join('?' * len(eids))})", eids).fetchone()["n"] if eids else 0
    att = con.execute("SELECT COUNT(*) n FROM practice WHERE questions LIKE ? ESCAPE '\\'", (photo_marker(pid),)).fetchone()["n"]
    return eids, subs, att


def photo_dict(con, r, full=False) -> dict:
    layout = json.loads(r["layout"])
    keys = photo_fit_keys(json.loads(r["keys"] or "{}"), layout, r["id"])
    n_keyed = sum(1 for x in keys["mcq"] if x is not None) + sum(1 for x in keys["tf"] if all(y in (0, 1) for y in x)) + sum(1 for x in keys["short"] if x)
    eids, subs, att = photo_usage(con, r["id"])
    lids = [x["id"] for x in con.execute(f"SELECT id FROM library WHERE exam_id IN ({','.join('?' * len(eids))}) ORDER BY id", eids).fetchall()] if eids else []
    fs = None
    if r["created_by"] != r["owner_id"]:
        u = con.execute("SELECT u.name, k.name cname FROM users u LEFT JOIN classes k ON k.id=u.class_id WHERE u.id=?", (r["created_by"],)).fetchone()
        fs = {"name": u["name"] if u else "", "class_name": (u["cname"] if u else None) or ""}
    pages = json.loads(r["pages"] or "[]")
    qimgs = photo_fit_qimgs(json.loads(r["qimgs"] or "[]"), layout)
    d = {"id": r["id"], "title": r["title"], "grade": r["grade"], "subject": r["subject"], "n_pages": len(pages), "layout": layout,
         "n_questions": sum(layout.values()), "n_keyed": n_keyed, "status": r["status"], "from_student": fs, "note": r["note"], "exam_id": r["exam_id"],
         "library_ids": lids, "used": {"submissions": subs, "attempts": att}, "created_at": r["created_at"], "updated_at": r["updated_at"],
         "n_cropped": sum(1 for x in qimgs if x)}
    if full:
        try:
            cuts = json.loads(r["cuts"] or "{}")
        except ValueError:
            cuts = {}
        d.update({"pages": pages, "keys": keys, "qimgs": qimgs, "cuts": cuts if isinstance(cuts, dict) else {}, "variation": photo_variation(r)})
    return d


def get_photo(con, user, pid):
    r = con.execute("SELECT * FROM photo_exams WHERE id=?", (pid,)).fetchone()
    if not r or (user["role"] != "admin" and r["owner_id"] != user["id"]):
        raise ApiError(404, "Không tìm thấy đề từ ảnh")
    return r


@route("POST", "/api/photo-exams/img", ("admin", "teacher", "student"))
def r_photo_img(c):
    """Tải một trang ảnh đề (JPEG/PNG, tối đa 3 MB). Học sinh bị giới hạn 60 ảnh / 10 phút."""
    key = f"photo:{c.user['id']}"
    if c.user["role"] == "student":
        wait = photo_limiter.blocked(key)
        if wait:
            raise ApiError(429, f"Bạn tải quá nhiều ảnh trong thời gian ngắn — thử lại sau {wait} giây")
    data = c.body.get("data") or ""
    m = re.fullmatch(r"data:(image/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)", data) if isinstance(data, str) else None
    if not m:
        raise ApiError(400, "Ảnh không hợp lệ (chỉ nhận JPEG/PNG)")
    try:
        raw = base64.b64decode(m.group(2))
    except ValueError:
        raise ApiError(400, "Ảnh không hợp lệ (chỉ nhận JPEG/PNG)")
    if len(raw) > 3 * 1024 * 1024:
        raise ApiError(400, "Ảnh quá lớn (tối đa 3 MB)")
    if c.user["role"] == "student":
        photo_limiter.fail(key)   # đếm mọi lần tải
    iid = secrets.token_hex(12)
    c.con.execute("INSERT INTO images(id,owner_id,mime,data,created_at) VALUES(?,?,?,?,?)", (iid, c.user["id"], m.group(1), raw, db.now()))
    return {"id": iid}


@route("GET", "/api/photo-exams", TEACHER_ROLES)
def r_photo_list(c):
    u = c.user
    rows = c.con.execute("SELECT * FROM photo_exams" + ("" if u["role"] == "admin" else " WHERE owner_id=?") + " ORDER BY created_at DESC, id DESC",
                         () if u["role"] == "admin" else (u["id"],)).fetchall()
    return {"items": [photo_dict(c.con, r) for r in rows]}


@route("GET", "/api/photo-exams/mine", ("student",))
def r_photo_mine(c):
    rows = c.con.execute("SELECT * FROM photo_exams WHERE created_by=? ORDER BY created_at DESC, id DESC", (c.user["id"],)).fetchall()
    return {"items": [{"id": r["id"], "title": r["title"], "n_pages": len(json.loads(r["pages"] or "[]")), "n_questions": sum(json.loads(r["layout"]).values()),
                       "status": r["status"], "created_at": r["created_at"]} for r in rows]}


@route("POST", "/api/photo-exams", ("admin", "teacher", "student"))
def r_photo_new(c):
    b, con, u = c.body, c.con, c.user
    title = need_str(b, "title", 150)
    subject, note = need_str(b, "subject", 60, False), need_str(b, "note", 500, False)
    grade = need_str(b, "grade", 4, False)
    if grade and grade not in ("6", "7", "8", "9", "10", "11", "12"):
        raise ApiError(400, "Khối phải từ 6 đến 12")
    layout = photo_layout(b.get("layout"))
    pages = photo_pages(con, b.get("pages"), {u["id"]})
    if u["role"] == "student":
        if not u["class_id"]:
            raise ApiError(400, "Bạn chưa thuộc lớp nào")
        cls = con.execute("SELECT owner_id FROM classes WHERE id=?", (u["class_id"],)).fetchone()
        if not cls:
            raise ApiError(400, "Bạn chưa thuộc lớp nào")
        if con.execute("SELECT COUNT(*) n FROM photo_exams WHERE created_by=? AND status='submitted'", (u["id"],)).fetchone()["n"] >= PHOTO_STUDENT_PENDING:
            raise ApiError(400, f"Bạn đang có {PHOTO_STUDENT_PENDING} đề chờ thầy cô; hãy chờ thầy cô xử lý hoặc xóa bớt")
        owner, status = cls["owner_id"], "submitted"
    else:
        owner, status = u["id"], "draft"
    now = db.now()
    pid = con.execute("INSERT INTO photo_exams(owner_id,created_by,title,subject,grade,pages,layout,keys,note,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                      (owner, u["id"], title, subject, grade, json.dumps(pages), json.dumps(layout), "{}", note, status, now, now)).lastrowid
    con.execute("UPDATE photo_exams SET keys=? WHERE id=?", (json.dumps(photo_fit_keys({}, layout, pid), ensure_ascii=False), pid))
    audit(con, u["id"], "photo_new", f"{title} (#{pid}, {len(pages)} trang)" + (" · học sinh gửi" if status == "submitted" else ""))
    return {"id": pid}


@route("GET", r"/api/photo-exams/(\d+)", TEACHER_ROLES)
def r_photo_get(c):
    return photo_dict(c.con, get_photo(c.con, c.user, int(c.p[0])), full=True)


def _photo_apply(q, nq):
    if (q.get("ans"), q.get("sol")) != (nq.get("ans"), nq.get("sol")):
        q.pop("aiAns", None)   # đáp án đã được giáo viên xác nhận
    for k in ("ans", "sol", "img"):
        if k in nq:
            q[k] = nq[k]
        else:
            q.pop(k, None)


def photo_sync(con, pid, old_var, new_var, structural) -> dict:
    """Đẩy đáp án / lời giải mới của đề ảnh vào mọi bản sao (đề kho, bài đã giao, lượt làm) và chấm lại.
    structural (đổi trang / số câu, chỉ khi chưa có ai làm): thay nguyên mã đề ở mọi bản sao."""
    out = {"submissions": 0, "practice": 0, "changed": 0}
    old = {q["id"]: q for q in old_var["questions"]}
    changes = {q["id"]: q for q in new_var["questions"] if q["id"] in old and (old[q["id"]].get("ans"), old[q["id"]].get("sol"), old[q["id"]].get("img")) != (q.get("ans"), q.get("sol"), q.get("img"))}
    if not structural and not changes:
        return out
    prefix = f"ph{pid}_"
    for e in photo_copies(con, pid):
        vs, hit = json.loads(e["variations"]), set()
        for vi, v in enumerate(vs):
            qs = v.get("questions", [])
            if not any(str(q.get("id", "")).startswith(prefix) for q in qs):
                continue
            if structural:
                vs[vi] = {**new_var, "code": v.get("code", new_var["code"]), "name": v.get("name", new_var["name"])}
                continue
            for q in qs:
                if q.get("id") in changes:
                    _photo_apply(q, changes[q["id"]])
                    hit.add(vi)
        if not structural and not hit:
            continue
        con.execute("UPDATE exams SET variations=? WHERE id=?", (json.dumps(vs, ensure_ascii=False), e["id"]))
        if structural:
            continue
        for s in con.execute("SELECT s.* FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.exam_id=? AND s.submitted_at IS NOT NULL", (e["id"],)).fetchall():
            if s["variation"] not in hit:
                continue
            sc, mx, details = grading.grade(vs[s["variation"]]["questions"], json.loads(s["answers"] or "[]"), reveal=False)   # chấm lại đúng cách lúc nộp bài
            con.execute("UPDATE submissions SET score=?, max_score=?, details=? WHERE id=?", (sc, mx, json.dumps(details, ensure_ascii=False), s["id"]))
            sc2, mx2 = recompute_score(con, con.execute("SELECT * FROM submissions WHERE id=?", (s["id"],)).fetchone())   # cộng lại điểm giáo viên chấm tay
            out["submissions"] += 1
            if abs(sc2 - (s["score"] or 0)) > 1e-9 or mx2 != s["max_score"]:
                out["changed"] += 1
    if structural:
        return out
    for p in con.execute("SELECT * FROM practice WHERE questions LIKE ? ESCAPE '\\'", (photo_marker(pid),)).fetchall():
        qs, hit = json.loads(p["questions"]), False
        for q in qs:
            if q.get("id") in changes:
                _photo_apply(q, changes[q["id"]])
                hit = True
        if not hit:
            continue
        out["practice"] += 1
        if p["submitted_at"]:
            if regrade_practice(con, p, qs):
                out["changed"] += 1
        else:
            con.execute("UPDATE practice SET questions=? WHERE id=?", (json.dumps(qs, ensure_ascii=False), p["id"]))
    return out


@route("PATCH", r"/api/photo-exams/(\d+)", TEACHER_ROLES)
def r_photo_patch(c):
    r, b, con = get_photo(c.con, c.user, int(c.p[0])), c.body, c.con
    sets = {}
    if "title" in b:
        sets["title"] = need_str(b, "title", 150)
    if "subject" in b:
        sets["subject"] = need_str(b, "subject", 60, False)
    if "grade" in b:
        g = need_str(b, "grade", 4, False)
        if g and g not in ("6", "7", "8", "9", "10", "11", "12"):
            raise ApiError(400, "Khối phải từ 6 đến 12")
        sets["grade"] = g
    if "note" in b:
        sets["note"] = need_str(b, "note", 500, False)
    old_layout, old_pages = json.loads(r["layout"]), json.loads(r["pages"] or "[]")
    layout = photo_layout(b["layout"], old_layout) if "layout" in b else old_layout
    pages = photo_pages(con, b["pages"], {c.user["id"], r["created_by"], r["owner_id"]}) if "pages" in b else old_pages
    structural = layout != old_layout or pages != old_pages
    if structural:
        _, subs, att = photo_usage(con, r["id"])
        if subs or att:
            raise ApiError(409, "Đề này đã có học sinh làm bài nên không đổi được trang ảnh hoặc số câu (vẫn sửa được đáp án)")
        sets["layout"], sets["pages"] = json.dumps(layout), json.dumps(pages)
    old_keys = json.loads(r["keys"] or "{}")
    if "keys" in b:
        keys = photo_merge_keys(old_keys, b["keys"], layout, r["id"])
    else:
        keys = photo_fit_keys(old_keys, layout, r["id"])
    sets["keys"] = json.dumps(keys, ensure_ascii=False)
    # ảnh cắt từng câu: đổi được cả khi đã có bài nộp (không ảnh hưởng điểm)
    qimgs = photo_fit_qimgs(json.loads(r["qimgs"] or "[]"), layout)
    if "qimgs" in b:
        raw, n = b["qimgs"], sum(layout.values())
        if not isinstance(raw, list) or len(raw) != n:
            raise ApiError(400, f"Ảnh cắt phải đủ {n} phần tử, mỗi phần tử là mã ảnh hoặc null")
        allowed = {c.user["id"], r["created_by"], r["owner_id"]}
        for x in raw:
            if x is None:
                continue
            if not valid_img_id(x):
                raise ApiError(400, "Có ảnh cắt không hợp lệ")
            im = con.execute("SELECT owner_id FROM images WHERE id=?", (x,)).fetchone()
            if not im or im["owner_id"] not in allowed:
                raise ApiError(400, "Có ảnh cắt không hợp lệ hoặc không phải ảnh do bạn tải lên")
        qimgs = list(raw)
    sets["qimgs"] = json.dumps(qimgs)
    if "cuts" in b:
        cuts = b["cuts"]
        if not isinstance(cuts, dict):
            raise ApiError(400, "Đường cắt không hợp lệ")
        blob = json.dumps(cuts, ensure_ascii=False)
        if len(blob.encode("utf-8")) > 60 * 1024:
            raise ApiError(400, "Dữ liệu đường cắt quá lớn (tối đa 60 KB)")
        sets["cuts"] = blob
    sets["updated_at"] = db.now()
    old_var = photo_variation(r)
    con.execute("UPDATE photo_exams SET " + ",".join(f"{k}=?" for k in sets) + " WHERE id=?", (*sets.values(), r["id"]))
    new_var = photo_variation(con.execute("SELECT * FROM photo_exams WHERE id=?", (r["id"],)).fetchone())
    res = photo_sync(con, r["id"], old_var, new_var, structural)
    for old_img in {q.get("img") for q in old_var["questions"]} - {q.get("img") for q in new_var["questions"]} - {None}:
        if valid_img_id(old_img):
            drop_image_if_unused(con, old_img)   # ảnh câu đã được cắt lại, không còn nơi nào dùng
    audit(con, c.user["id"], "photo_edit", f"{sets.get('title', r['title'])} (#{r['id']}) · chấm lại {res['submissions']} bài, {res['practice']} lượt")
    return {"ok": True, "regraded": res}


@route("DELETE", r"/api/photo-exams/(\d+)", ("admin", "teacher", "student"))
def r_photo_del(c):
    con, u = c.con, c.user
    r = con.execute("SELECT * FROM photo_exams WHERE id=?", (int(c.p[0]),)).fetchone()
    if u["role"] == "student":
        if not r or r["created_by"] != u["id"]:
            raise ApiError(404, "Không tìm thấy đề từ ảnh")
        if r["status"] != "submitted":
            raise ApiError(403, "Đề đã được thầy cô xử lý nên không xóa được")
    elif not r or (u["role"] != "admin" and r["owner_id"] != u["id"]):
        raise ApiError(404, "Không tìm thấy đề từ ảnh")
    con.execute("DELETE FROM photo_exams WHERE id=?", (r["id"],))
    for img in json.loads(r["pages"] or "[]") + [x for x in json.loads(r["qimgs"] or "[]") if x]:   # đề đã giao / đã vào kho vẫn dùng ảnh nên ảnh được giữ lại
        if valid_img_id(img):
            drop_image_if_unused(con, img)
    audit(con, u["id"], "photo_delete", f"{r['title']} (#{r['id']})")
    return {"ok": True}


@route("POST", r"/api/photo-exams/(\d+)/exam", TEACHER_ROLES)
def r_photo_exam(c):
    """Công bố đề: dựng (hoặc cập nhật) dòng exams của đề ảnh để giao bài / đưa vào kho."""
    r, con = get_photo(c.con, c.user, int(c.p[0])), c.con
    var = photo_variation(r)
    blob = json.dumps([var], ensure_ascii=False)
    eid = r["exam_id"]
    if eid and con.execute("SELECT 1 FROM exams WHERE id=?", (eid,)).fetchone():
        con.execute("UPDATE exams SET title=?, subject=?, grade=?, variations=? WHERE id=?", (r["title"], r["subject"], r["grade"], blob, eid))
    else:
        eid = con.execute("INSERT INTO exams(owner_id,title,subject,grade,topic,variations,created_at) VALUES(?,?,?,?,?,?,?)",
                          (r["owner_id"], r["title"], r["subject"], r["grade"], "", blob, db.now())).lastrowid
    con.execute("UPDATE photo_exams SET exam_id=?, status='published', updated_at=? WHERE id=?", (eid, db.now(), r["id"]))
    audit(con, c.user["id"], "photo_publish", f"{r['title']} (#{r['id']}) → đề {eid}")
    return {"exam_id": eid, "variations": [var]}


# ---------- điểm cộng tự luyện tập ----------
# Giáo viên đặt số điểm cộng cho mỗi câu làm đúng theo dạng câu (theo lớp). Điểm cộng dồn theo tháng (giờ Việt Nam) và
# tự về 0 khi sang tháng mới; các tháng cũ vẫn giữ để xem lại. Mỗi câu hỏi chỉ được cộng điểm lần đầu làm đúng trong tháng
# (luyện lại câu đã biết đáp án không được cộng thêm). Câu đúng/sai chỉ được cộng khi đúng cả 4 ý.
BONUS_DEFAULT = {"mcq": 10, "tf": 40, "short": 50}
BONUS_TYPES = ("mcq", "tf", "short")
VN_OFFSET = 7 * 3600
MONTH_RE = re.compile(r"\d{4}-(0[1-9]|1[0-2])")


def month_key(ts=None) -> str:
    return time.strftime("%Y-%m", time.gmtime((db.now() if ts is None else ts) + VN_OFFSET))


def bonus_config(con, class_id) -> dict:
    r = con.execute("SELECT mcq, tf, short FROM bonus_config WHERE class_id=?", (class_id,)).fetchone() if class_id else None
    return {t: r[t] for t in BONUS_TYPES} if r else dict(BONUS_DEFAULT)


def bonus_qid(q) -> str:
    qid = q.get("id")
    if isinstance(qid, str) and qid:
        return qid
    return "h" + hashlib.sha1(json.dumps([q.get("q"), q.get("opts"), q.get("sts")], ensure_ascii=False).encode()).hexdigest()[:20]


def award_bonus(con, user, practice_id, qs, details, ts) -> dict:
    """Cộng điểm cho các câu làm đúng hoàn toàn trong một lần tự luyện tập; ghi sổ để không cộng trùng."""
    cfg, month = bonus_config(con, user["class_id"]), month_key(ts)
    n = {t: 0 for t in BONUS_TYPES}
    repeat = 0
    for q, d in zip(qs, details):
        t = q.get("t")
        if t not in BONUS_TYPES or d.get("score") != 1 or not cfg[t]:
            continue
        cur = con.execute("INSERT OR IGNORE INTO bonus_q(student_id, month, qid) VALUES(?,?,?)", (user["id"], month, bonus_qid(q)))
        if cur.rowcount:
            n[t] += 1
        else:
            repeat += 1
    pts = sum(n[t] * cfg[t] for t in BONUS_TYPES)
    con.execute("INSERT OR REPLACE INTO bonus_log(practice_id, student_id, class_id, month, points, n_mcq, n_tf, n_short, n_repeat, at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (practice_id, user["id"], user["class_id"], month, pts, n["mcq"], n["tf"], n["short"], repeat, ts))
    total = con.execute("SELECT COALESCE(SUM(points),0) s FROM bonus_log WHERE student_id=? AND month=?", (user["id"], month)).fetchone()["s"]
    return {"points": pts, "counts": n, "repeat": repeat, "month": month, "month_total": total, "config": cfg}


def need_month(v) -> str:
    v = str(v or "").strip() or month_key()
    if not MONTH_RE.fullmatch(v):
        raise ApiError(400, "Tháng không hợp lệ (định dạng YYYY-MM)")
    return v


def class_bonus_table(con, class_id, month):
    """Bảng điểm cộng của các học sinh đang ở lớp trong một tháng, xếp hạng giảm dần (bằng điểm thì cùng hạng)."""
    studs = con.execute("SELECT id, name, username FROM users WHERE role='student' AND active=1 AND class_id=? ORDER BY name", (class_id,)).fetchall()
    agg = {r["student_id"]: r for r in con.execute(
        "SELECT student_id, SUM(points) pts, COUNT(*) n, SUM(n_mcq) m, SUM(n_tf) t, SUM(n_short) s, MAX(at) last FROM bonus_log "
        "WHERE month=? AND student_id IN (SELECT id FROM users WHERE role='student' AND class_id=?) GROUP BY student_id", (month, class_id)).fetchall()}
    rows = []
    for s in studs:
        a = agg.get(s["id"])
        rows.append({"id": s["id"], "name": s["name"], "username": s["username"], "points": a["pts"] if a else 0, "sessions": a["n"] if a else 0,
                     "mcq": a["m"] if a else 0, "tf": a["t"] if a else 0, "short": a["s"] if a else 0, "last": a["last"] if a else None})
    rows.sort(key=lambda r: (-r["points"], r["name"]))
    for i, r in enumerate(rows):
        r["rank"] = rows[i - 1]["rank"] if i and rows[i - 1]["points"] == r["points"] else i + 1
    return rows


def bonus_months(con, class_id):
    cur = month_key()
    ms = {r["month"] for r in con.execute(
        "SELECT DISTINCT month FROM bonus_log WHERE student_id IN (SELECT id FROM users WHERE role='student' AND class_id=?)", (class_id,)).fetchall()}
    return sorted(ms | {cur}, reverse=True)


@route("GET", r"/api/classes/(\d+)/bonus", TEACHER_ROLES)
def r_class_bonus(c):
    cls = get_class(c.con, c.user, int(c.p[0]))
    month = need_month(c.query.get("month"))
    return {"class": cls["name"], "month": month, "current": month_key(), "months": bonus_months(c.con, cls["id"]),
            "config": bonus_config(c.con, cls["id"]), "default": BONUS_DEFAULT, "students": class_bonus_table(c.con, cls["id"], month)}


@route("POST", r"/api/classes/(\d+)/bonus-config", TEACHER_ROLES)
def r_class_bonus_config(c):
    cls = get_class(c.con, c.user, int(c.p[0]))
    cfg = {t: need_int(c.body, t, 0, 10000, BONUS_DEFAULT[t]) for t in BONUS_TYPES}
    c.con.execute("INSERT OR REPLACE INTO bonus_config(class_id, mcq, tf, short, updated_by, updated_at) VALUES(?,?,?,?,?,?)",
                  (cls["id"], cfg["mcq"], cfg["tf"], cfg["short"], c.user["id"], db.now()))
    audit(c.con, c.user["id"], "bonus_config", f"lớp {cls['name']}: TN {cfg['mcq']} · Đ/S {cfg['tf']} · TLN {cfg['short']}")
    return {"ok": True, "config": cfg}


@route("GET", r"/api/students/(\d+)/bonus", TEACHER_ROLES)
def r_student_bonus(c):
    s = get_student(c.con, c.user, int(c.p[0]))
    month = need_month(c.query.get("month"))
    rows = c.con.execute("SELECT b.*, p.title, p.score, p.max_score FROM bonus_log b JOIN practice p ON p.id=b.practice_id "
                         "WHERE b.student_id=? AND b.month=? ORDER BY b.at DESC", (s["id"], month)).fetchall()
    return {"student": s["name"], "month": month, "total": sum(r["points"] for r in rows),
            "sessions": [{"id": r["practice_id"], "title": r["title"], "points": r["points"], "mcq": r["n_mcq"], "tf": r["n_tf"], "short": r["n_short"],
                          "repeat": r["n_repeat"], "score": r["score"], "max": r["max_score"], "at": r["at"]} for r in rows]}


@route("GET", "/api/bonus/me", ("student",))
def r_my_bonus(c):
    month = month_key()
    total = c.con.execute("SELECT COALESCE(SUM(points),0) s FROM bonus_log WHERE student_id=? AND month=?", (c.user["id"], month)).fetchone()["s"]
    hist = [dict(month=r["month"], points=r["s"]) for r in c.con.execute(
        "SELECT month, SUM(points) s FROM bonus_log WHERE student_id=? GROUP BY month ORDER BY month DESC LIMIT 12", (c.user["id"],)).fetchall()]
    rank = size = None
    if c.user["class_id"]:
        table = class_bonus_table(c.con, c.user["class_id"], month)
        size = len(table)
        rank = next((r["rank"] for r in table if r["id"] == c.user["id"]), None)
    return {"month": month, "points": total, "config": bonus_config(c.con, c.user["class_id"]), "rank": rank, "class_size": size, "history": hist}


# ---------- lịch học & điểm danh ----------
# Mỗi lớp có lịch học theo thứ trong tuần (kèm giờ học) và học phí mỗi buổi. Lịch lưu theo "áp dụng từ ngày" nên đổi lịch
# không làm sai các tháng đã qua. Ngày lớp có lịch: học sinh mặc định "có đi học"; giáo viên chỉ cần đánh dấu em nghỉ.
# Ngày không có lịch: mặc định không học; giáo viên vẫn tick "có học" được (học bù, học thêm).
WEEKDAY_VN = ("Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật")
ATT_STATUS = ("present", "absent", "none")


def today_vn() -> datetime.date:
    return datetime.datetime.fromtimestamp(db.now() + VN_OFFSET, datetime.timezone.utc).date()


def need_date(v, default=None) -> datetime.date:
    if not v:
        return default or today_vn()
    try:
        return datetime.date.fromisoformat(str(v))
    except ValueError:
        raise ApiError(400, "Ngày không hợp lệ (định dạng YYYY-MM-DD)")


def clean_days(v) -> dict:
    if not isinstance(v, dict):
        raise ApiError(400, "Lịch học không hợp lệ")
    out = {}
    for k, t in v.items():
        if str(k) not in ("0", "1", "2", "3", "4", "5", "6"):
            raise ApiError(400, "Lịch học không hợp lệ (thứ)")
        out[str(k)] = str(t or "").strip()[:40]
    return dict(sorted(out.items()))


def schedules(con, class_ids) -> dict:
    """{class_id: [(from_date, days, fee), ...]} sắp theo ngày áp dụng tăng dần."""
    out = {cid: [] for cid in class_ids}
    if class_ids:
        q = ",".join("?" * len(class_ids))
        for r in con.execute(f"SELECT class_id, from_date, days, fee FROM class_schedule WHERE class_id IN ({q}) ORDER BY from_date", list(class_ids)).fetchall():
            out[r["class_id"]].append((r["from_date"], json.loads(r["days"]), r["fee"]))
    return out


def sched_on(rows, d: datetime.date):
    """Lịch đang áp dụng ngày d: (days, fee) hoặc None nếu lớp chưa có lịch vào ngày đó."""
    iso, cur = d.isoformat(), None
    for f, days, fee in rows or []:
        if f <= iso:
            cur = (days, fee)
    return cur


def visible_classes(con, user):
    if user["role"] == "admin":
        return con.execute("SELECT * FROM classes ORDER BY name").fetchall()
    return con.execute("SELECT * FROM classes WHERE owner_id=? ORDER BY name", (user["id"],)).fetchall()


def att_students(con, user, class_id=None):
    cls = {k["id"]: k for k in visible_classes(con, user)}
    if class_id is not None:
        if class_id not in cls:
            raise ApiError(404, "Không tìm thấy lớp")
        cls = {class_id: cls[class_id]}
    if not cls:
        return cls, []
    q = ",".join("?" * len(cls))
    studs = con.execute(f"SELECT id, name, username, class_id, created_at FROM users WHERE role='student' AND active=1 AND class_id IN ({q}) ORDER BY name",
                        list(cls)).fetchall()
    return cls, studs


def joined_on(s) -> str:
    return datetime.datetime.fromtimestamp(s["created_at"] + VN_OFFSET, datetime.timezone.utc).date().isoformat()


def day_status(rec, sched, d: datetime.date, joined: str):
    """(trạng thái, có lịch?, giờ học) của một học sinh trong một ngày."""
    wd = str(d.weekday())
    # Ngày lớp có lịch thì học sinh nào của lớp cũng có lịch (không phụ thuộc ngày tạo tài khoản: giáo viên thường nhập học sinh sau khi lớp đã học)
    scheduled = bool(sched and wd in sched[0])
    if rec:
        return rec, scheduled, sched[0].get(wd, "") if sched else ""
    return ("present" if scheduled else "none"), scheduled, sched[0].get(wd, "") if sched else ""


@route("GET", r"/api/classes/(\d+)/schedule", TEACHER_ROLES)
def r_schedule(c):
    cls = get_class(c.con, c.user, int(c.p[0]))
    rows = schedules(c.con, [cls["id"]])[cls["id"]]
    cur = sched_on(rows, today_vn())
    nxt = [r for r in rows if r[0] > today_vn().isoformat()]
    show = nxt[-1] if nxt else (rows[-1] if rows else None)
    return {"class": cls["name"], "has": bool(rows), "days": show[1] if show else {}, "fee": show[2] if show else 0,
            "from": show[0] if show else None, "current": {"days": cur[0], "fee": cur[1]} if cur else None,
            "history": [{"from": f, "days": d, "fee": fee} for f, d, fee in rows][::-1][:10]}


@route("POST", r"/api/classes/(\d+)/schedule", TEACHER_ROLES)
def r_schedule_set(c):
    cls = get_class(c.con, c.user, int(c.p[0]))
    days = clean_days(c.body.get("days"))
    fee = need_int(c.body, "fee", 0, 100_000_000, 0)
    frm = need_date(c.body.get("from"))
    if abs((frm - today_vn()).days) > 400:
        raise ApiError(400, "Ngày áp dụng phải trong khoảng một năm quanh hôm nay")
    c.con.execute("INSERT OR REPLACE INTO class_schedule(class_id, from_date, days, fee, updated_by, updated_at) VALUES(?,?,?,?,?,?)",
                  (cls["id"], frm.isoformat(), json.dumps(days, ensure_ascii=False), fee, c.user["id"], db.now()))
    # lịch mới thay mọi lịch đặt cho các ngày sau đó
    c.con.execute("DELETE FROM class_schedule WHERE class_id=? AND from_date>?", (cls["id"], frm.isoformat()))
    audit(c.con, c.user["id"], "schedule", f"lớp {cls['name']}: {', '.join(WEEKDAY_VN[int(k)] for k in days) or 'không có buổi'} · {fee}đ/buổi · từ {frm.isoformat()}")
    return {"ok": True}


@route("GET", "/api/attendance", TEACHER_ROLES)
def r_attendance(c):
    d = need_date(c.query.get("date"))
    cid = int(c.query["class_id"]) if str(c.query.get("class_id") or "").isdigit() else None
    cls, studs = att_students(c.con, c.user, cid)
    sch = schedules(c.con, list(cls))
    recs = {r["student_id"]: r for r in c.con.execute("SELECT * FROM attendance WHERE date=?", (d.isoformat(),)).fetchall()}
    closed = {r["class_id"]: r for r in c.con.execute("SELECT * FROM att_close WHERE date=?", (d.isoformat(),)).fetchall()}
    out = []
    for s in studs:
        r = recs.get(s["id"])
        st, scheduled, tm = day_status(r["status"] if r else None, sched_on(sch[s["class_id"]], d), d, joined_on(s))
        out.append({"id": s["id"], "name": s["name"], "username": s["username"], "class_id": s["class_id"], "class_name": cls[s["class_id"]]["name"],
                    "scheduled": scheduled, "time": tm, "status": st, "marked": bool(r), "note": r["note"] if r else "",
                    "late_min": r["late_min"] if r and st == "present" else 0,
                    **{k: (r[k] if r and st == "present" else 0) for k in DISC_KEYS}})
    classes = []
    for k in cls.values():
        sc = sched_on(sch[k["id"]], d)
        classes.append({"id": k["id"], "name": k["name"], "has_schedule": bool(sch[k["id"]]),
                        "scheduled": bool(sc and str(d.weekday()) in sc[0]), "time": sc[0].get(str(d.weekday()), "") if sc else "",
                        "closed": k["id"] in closed, "closed_at": closed[k["id"]]["closed_at"] if k["id"] in closed else None})
    return {"date": d.isoformat(), "weekday": WEEKDAY_VN[d.weekday()], "today": today_vn().isoformat(), "classes": classes, "students": out,
            "discipline_fee": att_rules(c.con, c.user["id"], month_key(_date_ts(d.isoformat()) + 12 * 3600))["discipline_fee"]}


@route("POST", "/api/attendance", TEACHER_ROLES)
def r_attendance_set(c):
    d = need_date(c.body.get("date"))
    if (d - today_vn()).days > 31:
        raise ApiError(400, "Chỉ điểm danh trước tối đa 31 ngày")
    items = c.body.get("items")
    if not isinstance(items, list) or not items or len(items) > 2000:
        raise ApiError(400, "Danh sách điểm danh không hợp lệ")
    _, studs = att_students(c.con, c.user)
    mine = {s["id"]: s for s in studs}
    closed = {r["class_id"] for r in c.con.execute("SELECT class_id FROM att_close WHERE date=?", (d.isoformat(),)).fetchall()}
    n = 0
    for it in items:
        sid = it.get("student_id") if isinstance(it, dict) else None
        if sid not in mine:
            raise ApiError(404, "Không tìm thấy học sinh trong các lớp của bạn")
        if mine[sid]["class_id"] in closed:
            raise ApiError(409, f"Ngày {d.strftime('%d/%m/%Y')} đã chốt điểm danh cho lớp này — hãy bấm “Mở lại” để sửa")
        st = it.get("status")
        old = c.con.execute("SELECT late_min, noisy, phone, snack FROM attendance WHERE student_id=? AND date=?", (sid, d.isoformat())).fetchone()
        late = it.get("late_min", old["late_min"] if old else 0)
        if isinstance(late, bool) or not isinstance(late, (int, float)) or not 0 <= late <= 600:
            raise ApiError(400, "Số phút đi muộn phải từ 0 đến 600")
        disc = {}
        for k in DISC_KEYS:   # số lần mất trật tự / dùng điện thoại / ăn quà vặt trong buổi (không gửi lên thì giữ nguyên)
            v = it.get(k, old[k] if old else 0)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or v != int(v) or not 0 <= v <= 99:
                raise ApiError(400, f"Số lần {DISC_LABEL[k].lower()} phải là số nguyên từ 0 đến 99")
            disc[k] = int(v)
        if st == "auto":   # bỏ đánh dấu, quay về mặc định theo lịch
            c.con.execute("DELETE FROM attendance WHERE student_id=? AND date=?", (sid, d.isoformat()))
        elif st in ATT_STATUS:
            c.con.execute("INSERT OR REPLACE INTO attendance(student_id, date, status, class_id, note, marked_by, marked_at, late_min, noisy, phone, snack) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                          (sid, d.isoformat(), st, mine[sid]["class_id"], str(it.get("note") or "").strip()[:200], c.user["id"], db.now(),
                           int(late) if st == "present" else 0, *(disc[k] if st == "present" else 0 for k in DISC_KEYS)))   # chỉ học sinh đi học mới có số phút muộn và số lần vi phạm
        else:
            raise ApiError(400, "Trạng thái điểm danh không hợp lệ")
        n += 1
    audit(c.con, c.user["id"], "attendance", f"{d.isoformat()}: {n} học sinh")
    return {"ok": True, "saved": n}


@route("POST", "/api/attendance/close", TEACHER_ROLES)
def r_attendance_close(c):
    """Chốt (hoặc mở lại) điểm danh của một ngày cho một lớp (không gửi class_id = mọi lớp của giáo viên).
    Khi chốt: học sinh có lịch mà chưa được đánh dấu sẽ được ghi cố định là đi học; sau đó không sửa được cho đến khi mở lại."""
    d = need_date(c.body.get("date"))
    if d > today_vn():
        raise ApiError(400, "Chưa tới ngày này nên chưa chốt điểm danh được")
    cid = c.body.get("class_id")
    cls, studs = att_students(c.con, c.user, int(cid) if str(cid or "").isdigit() else None)
    if not cls:
        raise ApiError(404, "Không tìm thấy lớp")
    sch, iso, done, filled = schedules(c.con, list(cls)), d.isoformat(), 0, 0
    if c.body.get("closed", True):
        have = {r["student_id"] for r in c.con.execute("SELECT student_id FROM attendance WHERE date=?", (iso,)).fetchall()}
        for s in studs:
            sc = sched_on(sch[s["class_id"]], d)
            if s["id"] not in have and sc and str(d.weekday()) in sc[0]:
                c.con.execute("INSERT INTO attendance(student_id, date, status, class_id, note, marked_by, marked_at, late_min) VALUES(?,?,?,?,?,?,?,0)",
                              (s["id"], iso, "present", s["class_id"], "", c.user["id"], db.now()))
                filled += 1
        for k in cls:
            c.con.execute("INSERT OR REPLACE INTO att_close(date, class_id, closed_by, closed_at) VALUES(?,?,?,?)", (iso, k, c.user["id"], db.now()))
            done += 1
        audit(c.con, c.user["id"], "attendance_close", f"{iso}: {done} lớp, ghi cố định {filled} học sinh")
    else:
        for k in cls:
            c.con.execute("DELETE FROM att_close WHERE date=? AND class_id=?", (iso, k))
            done += 1
        audit(c.con, c.user["id"], "attendance_reopen", f"{iso}: {done} lớp")
    return {"ok": True, "classes": done, "filled": filled}


# ---------- quy tắc phạt đi muộn / thưởng điểm (đổi được theo tháng, áp dụng từ tháng đặt trở đi) ----------
RULE_DEFAULT = {"late_fee": 1000, "reward_min": 8.0, "reward_amount": 5000, "missed_penalty": 5000, "discipline_fee": 5000}
DISC_KEYS = ("noisy", "phone", "snack")
DISC_LABEL = {"noisy": "Mất trật tự", "phone": "Dùng điện thoại", "snack": "Ăn quà vặt"}


def att_rules(con, owner_id, month) -> dict:
    """Quy tắc của giáo viên có hiệu lực ở tháng `month`: bản ghi gần nhất không muộn hơn tháng đó, chưa đặt thì dùng mặc định."""
    r = con.execute("SELECT late_fee, reward_min, reward_amount, missed_penalty, discipline_fee, month FROM att_rules WHERE owner_id=? AND month<=? ORDER BY month DESC LIMIT 1",
                    (owner_id, month)).fetchone()
    out = dict(RULE_DEFAULT)
    out["from"] = None
    if r:
        out.update({k: r[k] for k in ("late_fee", "reward_min", "reward_amount", "missed_penalty", "discipline_fee")})
        out["from"] = r["month"]
    return out


def student_reward_min(con, sid, month, default_min) -> float:
    r = con.execute("SELECT reward_min FROM student_reward WHERE student_id=? AND month<=? ORDER BY month DESC LIMIT 1", (sid, month)).fetchone()
    return default_min if (not r or r["reward_min"] < 0) else r["reward_min"]


def test_rewards(con, sid, owner_id, month) -> list:
    """Các bài kiểm tra (bài giáo viên giao) được thưởng trong tháng: mỗi bài tính một lần, theo lần nộp đầu tiên đạt mức thưởng của học sinh.
    Điểm thưởng cộng dồn qua các bài."""
    rows = con.execute("SELECT s.assignment_id, s.score, s.max_score, s.submitted_at, a.title FROM submissions s JOIN assignments a ON a.id=s.assignment_id "
                       "WHERE s.student_id=? AND s.submitted_at IS NOT NULL AND s.max_score>0 AND a.count_bonus=1 ORDER BY s.submitted_at", (sid,)).fetchall()
    seen, out = set(), []
    for r in rows:
        if r["assignment_id"] in seen:
            continue
        mm = month_key(r["submitted_at"])
        rules = att_rules(con, owner_id, mm)
        s10 = r["score"] * 10.0 / r["max_score"]
        if s10 + 1e-9 >= student_reward_min(con, sid, mm, rules["reward_min"]) and rules["reward_amount"] > 0:
            seen.add(r["assignment_id"])
            if mm == month:
                out.append({"title": r["title"], "score10": round(s10, 2), "amount": rules["reward_amount"], "at": r["submitted_at"]})
    return out


def missed_assignments(con, sid, month, now=None) -> list:
    """Bài được giao cho học sinh đã QUÁ HẠN NỘP trong tháng `month` (theo ngày hết hạn) mà học sinh chưa nộp bài nào → bị trừ điểm theo quy tắc của giáo viên giao bài.
    Chỉ tính bài có hạn nộp (không hạn thì không biết lúc nào là quá hạn). Tính lại mỗi lần xem nên giáo viên gia hạn là hết bị trừ."""
    now = db.now() if now is None else now
    out = []
    for a in con.execute("SELECT a.id, a.title, a.owner_id, a.due_at FROM assignments a JOIN assignment_students s ON s.assignment_id=a.id "
                         "WHERE s.student_id=? AND a.count_penalty=1 AND a.due_at IS NOT NULL AND a.due_at<? AND NOT EXISTS("
                         "SELECT 1 FROM submissions x WHERE x.assignment_id=a.id AND x.student_id=? AND x.submitted_at IS NOT NULL) ORDER BY a.due_at",
                         (sid, now, sid)).fetchall():
        if month_key(a["due_at"]) != month:
            continue
        amount = att_rules(con, a["owner_id"], month)["missed_penalty"]
        if amount > 0:
            out.append({"id": a["id"], "title": a["title"], "due_at": a["due_at"], "amount": amount})
    return out


def point_adjusts(con, sid, month) -> list:
    """Các khoản giáo viên điều chỉnh điểm của học sinh trong tháng (cộng/trừ kèm lý do)."""
    return [{"id": r["id"], "amount": r["amount"], "reason": r["reason"], "at": r["at"]} for r in con.execute(
        "SELECT id, amount, reason, at FROM point_adjust WHERE student_id=? AND month=? ORDER BY at", (sid, month)).fetchall()]


def my_points(con, user, month) -> dict:
    """Điểm của một học sinh trong một tháng: thưởng bài kiểm tra + thưởng luyện tập − phạt đi muộn − phạt bài quá hạn không làm (cùng cách tính với thống kê của giáo viên)."""
    sid = user["id"]
    cls = con.execute("SELECT owner_id FROM classes WHERE id=?", (user["class_id"],)).fetchone() if user["class_id"] else None
    owner = cls["owner_id"] if cls else None
    rules = att_rules(con, owner, month)
    y, m = int(month[:4]), int(month[5:])
    first, last = datetime.date(y, m, 1), datetime.date(y, m, calendar.monthrange(y, m)[1])
    late_min = con.execute("SELECT COALESCE(SUM(late_min),0) s FROM attendance WHERE student_id=? AND status='present' AND date BETWEEN ? AND ? AND date<=?",
                           (sid, first.isoformat(), last.isoformat(), today_vn().isoformat())).fetchone()["s"]
    tests = test_rewards(con, sid, owner, month)
    practice = [{"title": r["title"], "points": r["points"], "at": r["at"]} for r in con.execute(
        "SELECT b.points, b.at, p.title FROM bonus_log b JOIN practice p ON p.id=b.practice_id WHERE b.student_id=? AND b.month=? AND b.points<>0 ORDER BY b.at DESC",
        (sid, month)).fetchall()]
    missed = missed_assignments(con, sid, month)
    adjusts = point_adjusts(con, sid, month)
    disc = [{"date": r["date"], "noisy": r["noisy"], "phone": r["phone"], "snack": r["snack"], "times": r["noisy"] + r["phone"] + r["snack"],
             "amount": -(r["noisy"] + r["phone"] + r["snack"]) * rules["discipline_fee"]} for r in con.execute(
        "SELECT date, noisy, phone, snack FROM attendance WHERE student_id=? AND status='present' AND noisy+phone+snack>0 AND date BETWEEN ? AND ? AND date<=? ORDER BY date",
        (sid, first.isoformat(), last.isoformat(), today_vn().isoformat())).fetchall()] if rules["discipline_fee"] > 0 else []
    parts = {"tests": sum(t["amount"] for t in tests), "practice": sum(p["points"] for p in practice),
             "late": -late_min * rules["late_fee"], "missed": -sum(x["amount"] for x in missed), "discipline": sum(x["amount"] for x in disc), "adjust": sum(a["amount"] for a in adjusts)}
    return {"month": month, "net": sum(parts.values()), "parts": parts, "tests": tests, "practice": practice, "late_min": late_min, "missed": missed, "adjusts": adjusts, "discipline": disc,
            "rules": {k: rules[k] for k in ("late_fee", "reward_min", "reward_amount", "missed_penalty", "discipline_fee")}}


def _date_ts(iso) -> int:
    """Thời điểm 00:00 (giờ Việt Nam) của một ngày YYYY-MM-DD."""
    d = datetime.date.fromisoformat(iso)
    return int(datetime.datetime(d.year, d.month, d.day, tzinfo=datetime.timezone.utc).timestamp()) - VN_OFFSET


def _owner_of(con, class_id):
    r = con.execute("SELECT owner_id FROM classes WHERE id=?", (class_id,)).fetchone() if class_id else None
    return r["owner_id"] if r else None


def point_events(con, s, month) -> list:
    """Mọi khoản cộng/trừ điểm của học sinh `s` (hàng users: id, class_id) trong tháng `month`, theo cùng cách tính với `my_points`.
    Mỗi khoản: kind (tests/practice/late/missed), title, detail, amount (+ cộng, − trừ), at (giây), month."""
    sid, owner = s["id"], _owner_of(con, s["class_id"])
    rules = att_rules(con, owner, month)
    ev = []
    for t in test_rewards(con, sid, owner, month):
        ev.append({"kind": "tests", "title": t["title"], "detail": f"Bài kiểm tra {str(t['score10']).replace('.', ',')}/10", "amount": t["amount"], "at": t["at"]})
    for r in con.execute("SELECT b.points, b.at, p.title FROM bonus_log b JOIN practice p ON p.id=b.practice_id WHERE b.student_id=? AND b.month=? AND b.points<>0",
                         (sid, month)).fetchall():
        ev.append({"kind": "practice", "title": r["title"], "detail": "Tự luyện tập", "amount": r["points"], "at": r["at"]})
    y, m = int(month[:4]), int(month[5:])
    first, last = datetime.date(y, m, 1), datetime.date(y, m, calendar.monthrange(y, m)[1])
    for r in con.execute("SELECT date, late_min FROM attendance WHERE student_id=? AND status='present' AND late_min>0 AND date BETWEEN ? AND ? AND date<=?",
                         (sid, first.isoformat(), last.isoformat(), today_vn().isoformat())).fetchall():
        if rules["late_fee"] > 0:
            ev.append({"kind": "late", "title": f"Đi muộn ngày {r['date'][8:10]}/{r['date'][5:7]}", "detail": f"{r['late_min']} phút × {rules['late_fee']:,}".replace(",", "."),
                       "amount": -r["late_min"] * rules["late_fee"], "at": _date_ts(r["date"])})
    if rules["discipline_fee"] > 0:
        for r in con.execute("SELECT date, noisy, phone, snack FROM attendance WHERE student_id=? AND status='present' AND noisy+phone+snack>0 AND date BETWEEN ? AND ? AND date<=?",
                             (sid, first.isoformat(), last.isoformat(), today_vn().isoformat())).fetchall():
            n = r["noisy"] + r["phone"] + r["snack"]
            what = " · ".join(f"{DISC_LABEL[k]} {r[k]}" for k in DISC_KEYS if r[k])
            ev.append({"kind": "discipline", "title": f"Vi phạm ngày {r['date'][8:10]}/{r['date'][5:7]}", "detail": f"{what} ({n} lần × {rules['discipline_fee']:,})".replace(",", "."),
                       "amount": -n * rules["discipline_fee"], "at": _date_ts(r["date"])})
    for x in missed_assignments(con, sid, month):
        ev.append({"kind": "missed", "title": x["title"], "detail": "Quá hạn nộp, chưa làm bài", "amount": -x["amount"], "at": x["due_at"]})
    for a in point_adjusts(con, sid, month):
        ev.append({"kind": "adjust", "title": a["reason"], "detail": "Giáo viên điều chỉnh", "amount": a["amount"], "at": a["at"], "adj_id": a["id"]})
    for e in ev:
        e["month"] = month
    return ev


def student_events(con, s) -> list:
    """Toàn bộ lịch sử điểm của học sinh từ lúc có dữ liệu đầu tiên đến nay (tối đa 36 tháng), cũ → mới, kèm số dư lũy kế `balance`."""
    sid, cur = s["id"], month_key()
    cand = [month_key(s["created_at"])]
    for q, col in (("SELECT MIN(date) v FROM attendance WHERE student_id=? AND (late_min>0 OR noisy+phone+snack>0)", None),
                   ("SELECT MIN(submitted_at) v FROM submissions WHERE student_id=? AND submitted_at IS NOT NULL", "ts"),
                   ("SELECT MIN(month) v FROM bonus_log WHERE student_id=?", None),
                   ("SELECT MIN(month) v FROM point_adjust WHERE student_id=?", None),
                   ("SELECT MIN(a.due_at) v FROM assignments a JOIN assignment_students x ON x.assignment_id=a.id WHERE x.student_id=? AND a.due_at IS NOT NULL", "ts")):
        v = con.execute(q, (sid,)).fetchone()["v"]
        if v:
            cand.append(month_key(v) if col == "ts" else str(v)[:7])
    y, m = int(min(cand)[:4]), int(min(cand)[5:])
    cy, cm = int(cur[:4]), int(cur[5:])
    months = []
    while (y, m) <= (cy, cm):
        months.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    ev = []
    for mm in months[-36:]:
        ev.extend(point_events(con, s, mm))
    ev.sort(key=lambda e: (e["at"] or 0, e["kind"]))
    bal = 0
    for e in ev:
        bal += e["amount"]
        e["balance"] = bal
    return ev


def _sum_events(ev) -> dict:
    out = {"plus": 0, "minus": 0, "net": 0, "parts": {"tests": 0, "practice": 0, "late": 0, "missed": 0, "discipline": 0, "adjust": 0}}
    for e in ev:
        out["plus" if e["amount"] > 0 else "minus"] += abs(e["amount"])
        out["net"] += e["amount"]
        out["parts"][e["kind"]] += e["amount"]
    return out


def _month_list(n=12) -> list:
    cur = month_key()
    y, m = int(cur[:4]), int(cur[5:])
    out = []
    for i in range(n):
        mm = m - i
        out.append(f"{y + (mm - 1) // 12:04d}-{(mm - 1) % 12 + 1:02d}")
    return out


@route("GET", "/api/points/board", TEACHER_ROLES)
def r_points_board(c):
    """Bảng quản lý điểm của lớp: điểm cộng, điểm trừ, điểm hiện tại, xếp hạng giảm dần. month = all (từ trước đến nay) hoặc YYYY-MM."""
    month = c.query.get("month") or "all"
    if month != "all":
        month = need_month(month)
    cid = int(c.query["class_id"]) if str(c.query.get("class_id") or "").isdigit() else None
    cls, studs = att_students(c.con, c.user, cid)
    rows = []
    for s in studs:
        ev = [e for e in student_events(c.con, s) if month == "all" or e["month"] == month]
        r = {"id": s["id"], "name": s["name"], "username": s["username"], "class_id": s["class_id"], "class_name": cls[s["class_id"]]["name"], "events": len(ev)}
        r.update(_sum_events(ev))
        rows.append(r)
    rows.sort(key=lambda r: (-r["net"], r["name"]))
    for i, r in enumerate(rows):
        r["rank"] = rows[i - 1]["rank"] if i and rows[i - 1]["net"] == r["net"] else i + 1
    return {"month": month, "months": _month_list(), "current": month_key(), "classes": [{"id": k["id"], "name": k["name"]} for k in cls.values()], "students": rows,
            "totals": {"plus": sum(r["plus"] for r in rows), "minus": sum(r["minus"] for r in rows), "net": sum(r["net"] for r in rows),
                       "negative": sum(1 for r in rows if r["net"] < 0), "students": len(rows)}}


@route("GET", r"/api/points/student/(\d+)", TEACHER_ROLES)
def r_points_student(c):
    """Lịch sử điểm của một học sinh: từng khoản cộng/trừ kèm số dư lũy kế, và tổng hợp theo tháng."""
    sid = int(c.p[0])
    s = _my_student(c.con, c.user, sid)
    cls = {k["id"]: k for k in visible_classes(c.con, c.user)}
    ev = student_events(c.con, s)
    by_month = {}
    for e in ev:
        b = by_month.setdefault(e["month"], {"month": e["month"], "plus": 0, "minus": 0, "net": 0})
        b["plus" if e["amount"] > 0 else "minus"] += abs(e["amount"])
        b["net"] += e["amount"]
    out = {"student": {"id": s["id"], "name": s["name"], "username": s["username"], "class_name": cls[s["class_id"]]["name"]},
           "events": ev, "months": sorted(by_month.values(), key=lambda b: b["month"], reverse=True)}
    out.update(_sum_events(ev))
    return out


def _my_student(con, user, sid):
    """Học sinh nằm trong các lớp giáo viên được quản lý (admin: mọi lớp) — nếu không thì 404."""
    cls, studs = att_students(con, user)
    s = next((x for x in studs if x["id"] == sid), None)
    if not s:
        raise ApiError(404, "Không tìm thấy học sinh trong các lớp của bạn")
    return s


@route("POST", "/api/points/adjust", TEACHER_ROLES)
def r_points_adjust(c):
    """Giáo viên điều chỉnh điểm của một học sinh: cộng (số dương) hoặc trừ (số âm), bắt buộc ghi lý do; có thể chọn ngày (không ở tương lai)."""
    s = _my_student(c.con, c.user, need_int(c.body, "student_id"))
    amount = need_int(c.body, "amount", -100_000_000, 100_000_000)
    if amount == 0:
        raise ApiError(400, "Số điểm điều chỉnh phải khác 0")
    reason = need_str(c.body, "reason", 200)
    date = c.body.get("date")
    if date in (None, ""):
        at = db.now()
    else:
        try:
            d = datetime.date.fromisoformat(str(date))
        except ValueError:
            raise ApiError(400, "Ngày không hợp lệ")
        if d > today_vn():
            raise ApiError(400, "Ngày điều chỉnh không được ở tương lai")
        at = _date_ts(d.isoformat()) + 12 * 3600
    cur = c.con.execute("INSERT INTO point_adjust(student_id, amount, reason, at, month, created_by, created_at) VALUES(?,?,?,?,?,?,?)",
                        (s["id"], amount, reason, at, month_key(at), c.user["id"], db.now()))
    audit(c.con, c.user["id"], "point_adjust", f"{s['name']}: {amount:+d} · {reason}")
    return {"ok": True, "id": cur.lastrowid}


@route("DELETE", r"/api/points/adjust/(\d+)", TEACHER_ROLES)
def r_points_adjust_del(c):
    a = c.con.execute("SELECT * FROM point_adjust WHERE id=?", (int(c.p[0]),)).fetchone()
    if not a:
        raise ApiError(404, "Không tìm thấy khoản điều chỉnh")
    s = _my_student(c.con, c.user, a["student_id"])
    c.con.execute("DELETE FROM point_adjust WHERE id=?", (a["id"],))
    audit(c.con, c.user["id"], "point_adjust_del", f"{s['name']}: bỏ {a['amount']:+d} · {a['reason']}")
    return {"ok": True}


@route("GET", "/api/points/me", ("student",))
def r_my_points(c):
    month = need_month(c.query.get("month") or month_key())
    out = my_points(c.con, c.user, month)
    cur = month_key()
    y, m = int(cur[:4]), int(cur[5:])
    months = []
    for i in range(6):
        mm = m - i
        yy = y + (mm - 1) // 12
        months.append(f"{yy:04d}-{(mm - 1) % 12 + 1:02d}")
    out["history"] = [{"month": x, "net": out["net"] if x == month else my_points(c.con, c.user, x)["net"]} for x in months]
    return out


@route("GET", "/api/att-rules", TEACHER_ROLES)
def r_att_rules(c):
    month = need_month(c.query.get("month") or month_key())
    cls, studs = att_students(c.con, c.user)
    rules = att_rules(c.con, c.user["id"], month)
    return {"month": month, "rules": rules, "default": RULE_DEFAULT,
            "students": [{"id": s["id"], "name": s["name"], "class_name": cls[s["class_id"]]["name"],
                          "reward_min": student_reward_min(c.con, s["id"], month, rules["reward_min"]),
                          "custom": abs(student_reward_min(c.con, s["id"], month, rules["reward_min"]) - rules["reward_min"]) > 1e-9} for s in studs]}


@route("POST", "/api/att-rules", TEACHER_ROLES)
def r_att_rules_set(c):
    month = need_month(c.body.get("month") or month_key())
    fee = need_int(c.body, "late_fee", 0, 1_000_000, RULE_DEFAULT["late_fee"])
    amount = need_int(c.body, "reward_amount", 0, 100_000_000, RULE_DEFAULT["reward_amount"])
    miss = need_int(c.body, "missed_penalty", 0, 100_000_000, RULE_DEFAULT["missed_penalty"])
    dfee = need_int(c.body, "discipline_fee", 0, 100_000_000, RULE_DEFAULT["discipline_fee"])
    rmin = c.body.get("reward_min", RULE_DEFAULT["reward_min"])
    if isinstance(rmin, bool) or not isinstance(rmin, (int, float)) or not 0 <= rmin <= 10:
        raise ApiError(400, "Mức điểm được thưởng phải từ 0 đến 10")
    c.con.execute("INSERT OR REPLACE INTO att_rules(owner_id, month, late_fee, reward_min, reward_amount, missed_penalty, discipline_fee, updated_at) VALUES(?,?,?,?,?,?,?,?)",
                  (c.user["id"], month, fee, float(rmin), amount, miss, dfee, db.now()))
    audit(c.con, c.user["id"], "att_rules", f"từ {month}: muộn {fee}đ/phút · thưởng ≥{rmin} → +{amount} · bài quá hạn không làm −{miss} · vi phạm −{dfee}/lần")
    return {"ok": True}


@route("POST", "/api/att-rules/student", TEACHER_ROLES)
def r_att_rules_student(c):
    month = need_month(c.body.get("month") or month_key())
    _, studs = att_students(c.con, c.user)
    sid = need_int(c.body, "student_id")
    if sid not in {s["id"] for s in studs}:
        raise ApiError(404, "Không tìm thấy học sinh trong các lớp của bạn")
    v = c.body.get("reward_min")
    if v is None or v == "":
        v = -1   # dùng mức mặc định
    elif isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 10:
        raise ApiError(400, "Mức điểm được thưởng phải từ 0 đến 10")
    c.con.execute("INSERT OR REPLACE INTO student_reward(student_id, month, reward_min) VALUES(?,?,?)", (sid, month, float(v)))
    return {"ok": True}


@route("POST", "/api/tuition/paid", TEACHER_ROLES)
def r_tuition_paid(c):
    """Đánh dấu / bỏ đánh dấu học sinh đã đóng học phí của một tháng."""
    month = need_month(c.body.get("month"))
    _, studs = att_students(c.con, c.user)
    sid = need_int(c.body, "student_id")
    s = next((x for x in studs if x["id"] == sid), None)
    if not s:
        raise ApiError(404, "Không tìm thấy học sinh trong các lớp của bạn")
    if c.body.get("paid"):
        at = db.now()
        c.con.execute("INSERT OR REPLACE INTO tuition_paid(student_id, month, paid_at, marked_by) VALUES(?,?,?,?)", (sid, month, at, c.user["id"]))
    else:
        at = None
        c.con.execute("DELETE FROM tuition_paid WHERE student_id=? AND month=?", (sid, month))
    audit(c.con, c.user["id"], "tuition_paid", f"{s['name']} · tháng {month}: {'đã đóng' if at else 'bỏ đánh dấu đã đóng'}")
    return {"ok": True, "paid": at}


@route("GET", "/api/attendance/stats", TEACHER_ROLES)
def r_attendance_stats(c):
    month = need_month(c.query.get("month"))
    cid = int(c.query["class_id"]) if str(c.query.get("class_id") or "").isdigit() else None
    y, m = int(month[:4]), int(month[5:])
    first, ndays = datetime.date(y, m, 1), calendar.monthrange(y, m)[1]
    last, today = datetime.date(y, m, ndays), today_vn()
    cls, studs = att_students(c.con, c.user, cid)
    sch = schedules(c.con, list(cls))
    prev = f"{y - 1:04d}-12" if m == 1 else f"{y:04d}-{m - 1:02d}"
    recs, paid = {}, {}
    if studs:
        q = ",".join("?" * len(studs))
        for r in c.con.execute(f"SELECT student_id, month, paid_at FROM tuition_paid WHERE month IN (?,?) AND student_id IN ({q})",
                               [month, prev] + [s["id"] for s in studs]).fetchall():
            paid[(r["student_id"], r["month"])] = r["paid_at"]
        for r in c.con.execute(f"SELECT student_id, date, status, note, late_min, noisy, phone, snack FROM attendance WHERE date BETWEEN ? AND ? AND student_id IN ({q})",
                               [first.isoformat(), last.isoformat()] + [s["id"] for s in studs]).fetchall():
            recs[(r["student_id"], r["date"])] = r
    out = []
    for s in studs:
        joined, marks, present, absent, planned, amount, notes, late = joined_on(s), [], 0, 0, 0, 0, [], 0
        disc = {k: 0 for k in DISC_KEYS}
        for i in range(ndays):
            d = first + datetime.timedelta(days=i)
            if d > today:
                marks.append(" ")
                continue
            r = recs.get((s["id"], d.isoformat()))
            sc = sched_on(sch[s["class_id"]], d)
            st, scheduled, _ = day_status(r["status"] if r else None, sc, d, joined)
            planned += scheduled
            if st == "present":
                present += 1
                amount += sc[1] if sc else 0
                late += r["late_min"] if r else 0
                if r:
                    for k in DISC_KEYS:
                        disc[k] += r[k]
                marks.append("P" if r else "p")
            elif st == "absent":
                absent += 1
                marks.append("A")
                if r["note"]:
                    notes.append(f"{d.day:02d}/{m:02d}: {r['note']}")
            else:
                marks.append("x" if scheduled else ".")   # x: có lịch nhưng giáo viên đánh dấu không học (lớp nghỉ)
        # điểm phạt đi muộn + điểm thưởng (bài kiểm tra đạt mức thưởng, bài tự luyện tập) → điểm ròng của tháng
        owner = cls[s["class_id"]]["owner_id"]
        rules = att_rules(c.con, owner, month)
        fine = late * rules["late_fee"]
        disc_fine = sum(disc.values()) * rules["discipline_fee"]
        tests = test_rewards(c.con, s["id"], owner, month)
        test_pts = sum(t["amount"] for t in tests)
        practice_pts = c.con.execute("SELECT COALESCE(SUM(points),0) s FROM bonus_log WHERE student_id=? AND month=?", (s["id"], month)).fetchone()["s"]
        missed = missed_assignments(c.con, s["id"], month)
        missed_fine = sum(m_["amount"] for m_ in missed)
        out.append({"id": s["id"], "name": s["name"], "username": s["username"], "class_id": s["class_id"], "class_name": cls[s["class_id"]]["name"],
                    "present": present, "absent": absent, "planned": planned, "amount": amount, "marks": "".join(marks), "notes": notes,
                    "late_min": late, "late_fine": fine, "tests": tests, "test_reward": test_pts, "practice_bonus": practice_pts,
                    "missed": missed, "missed_fine": missed_fine, "disc": disc, "disc_times": sum(disc.values()), "disc_fine": disc_fine,
                    "net_points": test_pts + practice_pts - fine - missed_fine - disc_fine,
                    "paid": paid.get((s["id"], month)), "paid_prev": paid.get((s["id"], prev))})
    fees = {k: (sched_on(sch[k], min(today, last)) or (None, 0))[1] for k in cls}
    return {"month": month, "prev_month": prev, "days": ndays, "first_weekday": first.weekday(), "today": today.isoformat(),
            "classes": [{"id": k["id"], "name": k["name"], "fee": fees[k["id"]]} for k in cls.values()], "students": out,
            "total": sum(x["amount"] for x in out), "total_late_fine": sum(x["late_fine"] for x in out), "total_missed_fine": sum(x["missed_fine"] for x in out), "total_disc_fine": sum(x["disc_fine"] for x in out),
            "total_reward": sum(x["test_reward"] + x["practice_bonus"] for x in out)}


# ---------- bảng tin ----------
POST_VIS = ("Công khai", "Người theo dõi", "Riêng tư")


def post_visible_sql(u):
    """Điều kiện SQL: người dùng xem được bài. Dùng kèm post_vis_args(u).
    Công khai: ai cũng xem · Người theo dõi: người đang theo dõi tác giả · Riêng tư: chỉ người được chia sẻ (cả lớp hoặc từng người);
    tác giả luôn xem được bài của mình; quản trị xem được tất cả; giáo viên xem được bài chia sẻ cho lớp mình quản lý; phụ huynh xem được bài chia sẻ cho con hoặc lớp của con."""
    return ("(p.visibility='Công khai' OR p.author_id=:uid OR :adm=1"
            " OR (p.visibility='Người theo dõi' AND EXISTS(SELECT 1 FROM follows f WHERE f.user_id=:uid AND f.target_id=p.author_id))"
            " OR (p.visibility='Riêng tư' AND EXISTS(SELECT 1 FROM post_shares s WHERE s.post_id=p.id AND ("
            "(s.kind='user' AND (s.target_id=:uid OR s.target_id IN (SELECT student_id FROM parent_links WHERE parent_id=:uid)))"
            " OR (s.kind='class' AND (s.target_id=(SELECT class_id FROM users WHERE id=:uid)"
            " OR s.target_id IN (SELECT id FROM classes WHERE owner_id=:uid)"
            " OR s.target_id IN (SELECT k.class_id FROM users k JOIN parent_links l ON l.student_id=k.id WHERE l.parent_id=:uid)))))))")


def post_vis_args(u):
    return {"uid": u["id"], "adm": 1 if u["role"] == "admin" else 0}


def share_targets(con, user):
    """Lớp và người mà người dùng được phép chia sẻ bài riêng tư tới: giáo viên → lớp của mình, học sinh trong lớp, phụ huynh của các em và các giáo viên khác; quản trị → tất cả."""
    cls = [dict(r) for r in visible_classes(con, user)]
    ids = [k["id"] for k in cls]
    q = ",".join("?" * len(ids)) or "NULL"
    studs = [dict(r) for r in con.execute(f"SELECT id, name, class_id FROM users WHERE role='student' AND active=1 AND class_id IN ({q}) ORDER BY name", ids).fetchall()]
    sids = [s["id"] for s in studs]
    q2 = ",".join("?" * len(sids)) or "NULL"
    pars = [dict(r) for r in con.execute(f"SELECT DISTINCT u.id, u.name FROM users u JOIN parent_links l ON l.parent_id=u.id WHERE u.active=1 AND l.student_id IN ({q2}) ORDER BY u.name", sids).fetchall()]
    teachers = [dict(r) for r in con.execute("SELECT id, name FROM users WHERE role IN ('teacher','admin') AND active=1 AND id<>? ORDER BY name", (user["id"],)).fetchall()]
    cname = {k["id"]: k["name"] for k in cls}
    return {"classes": [{"id": k["id"], "name": k["name"], "students": sum(1 for s in studs if s["class_id"] == k["id"])} for k in cls],
            "students": [{"id": s["id"], "name": s["name"], "class_name": cname.get(s["class_id"], "")} for s in studs],
            "parents": pars, "teachers": teachers}


def clean_shares(con, user, b):
    """Danh sách chia sẻ (lớp, người) hợp lệ từ yêu cầu; chỉ nhận lớp / người nằm trong phạm vi được phép."""
    t = share_targets(con, user)
    ok_c, ok_u = {k["id"] for k in t["classes"]}, {x["id"] for g in ("students", "parents", "teachers") for x in t[g]}
    out = []
    for key, kind, ok in (("share_classes", "class", ok_c), ("share_users", "user", ok_u)):
        v = b.get(key) or []
        if not isinstance(v, list) or len(v) > 300:
            raise ApiError(400, "Danh sách chia sẻ không hợp lệ")
        for i in dict.fromkeys(v):
            if isinstance(i, bool) or not isinstance(i, int) or i not in ok:
                raise ApiError(400, "Có lớp hoặc người không nằm trong phạm vi bạn được chia sẻ")
            out.append((kind, i))
    return out


def set_shares(con, pid, shares):
    con.execute("DELETE FROM post_shares WHERE post_id=?", (pid,))
    for kind, i in shares:
        con.execute("INSERT OR IGNORE INTO post_shares(post_id, kind, target_id) VALUES(?,?,?)", (pid, kind, i))


def post_shares_dict(con, pid):
    cl = [dict(r) for r in con.execute("SELECT k.id, k.name FROM post_shares s JOIN classes k ON k.id=s.target_id WHERE s.post_id=? AND s.kind='class' ORDER BY k.name", (pid,)).fetchall()]
    us = [dict(r) for r in con.execute("SELECT u.id, u.name, u.role FROM post_shares s JOIN users u ON u.id=s.target_id WHERE s.post_id=? AND s.kind='user' ORDER BY u.name", (pid,)).fetchall()]
    return {"classes": cl, "users": us}


def post_files(con, pid):
    return [dict(x) for x in con.execute("SELECT f.id, f.name, f.size FROM post_files pf JOIN files f ON f.id=pf.file_id WHERE pf.post_id=? ORDER BY pf.ord, f.id", (pid,)).fetchall()]


def remove_file(con, fid):
    f = con.execute("SELECT path FROM files WHERE id=?", (fid,)).fetchone()
    if f:
        try:
            os.remove(os.path.join(db.UPLOAD_DIR, os.path.basename(f["path"])))
        except OSError:
            pass
    con.execute("DELETE FROM files WHERE id=?", (fid,))
    con.execute("DELETE FROM post_files WHERE file_id=?", (fid,))


POST_MAX_FILES = 10


def post_uploads(b):
    """Tệp mới gửi kèm bài: danh sách `files` (nhiều ảnh) hoặc `file` (bản cũ, một tệp)."""
    fs = b.get("files")
    if fs is None:
        fs = [b["file"]] if b.get("file") else []
    if not isinstance(fs, list):
        raise ApiError(400, "Danh sách tệp không hợp lệ")
    return [f for f in fs if f]


def post_dict(con, r, uid, role=None):
    files = post_files(con, r["id"])
    file = files[0] if files else None
    return {"id": r["id"], "kind": r["kind"], "title": r["title"], "text": r["text"], "tags": json.loads(r["tags"] or "[]"),
            "visibility": r["visibility"], "created_at": r["created_at"],
            "author": {"id": r["author_id"], "name": r["aname"], "role": r["arole"]},
            "likes": con.execute("SELECT COUNT(*) n FROM post_likes WHERE post_id=?", (r["id"],)).fetchone()["n"],
            "liked": bool(con.execute("SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?", (r["id"], uid)).fetchone()),
            "saved": bool(con.execute("SELECT 1 FROM post_saves WHERE post_id=? AND user_id=?", (r["id"], uid)).fetchone()),
            "comments": con.execute("SELECT COUNT(*) n FROM comments WHERE post_id=?", (r["id"],)).fetchone()["n"],
            "followed": bool(con.execute("SELECT 1 FROM follows WHERE user_id=? AND target_id=?", (uid, r["author_id"])).fetchone()),
            "file": file, "files": files,
            "can_edit": r["author_id"] == uid or role == "admin",
            "shares": post_shares_dict(con, r["id"]) if r["visibility"] == "Riêng tư" and (r["author_id"] == uid or role == "admin") else None}


@route("GET", "/api/posts", "any")
def r_posts(c):
    u, q = c.user, c.query
    mode = q.get("mode", "foryou")
    sql = ("SELECT p.*, a.name aname, a.role arole FROM posts p JOIN users a ON a.id=p.author_id WHERE " + post_visible_sql(u))
    args = post_vis_args(u)
    if mode == "following":
        sql += " AND (p.author_id=:uid OR EXISTS(SELECT 1 FROM follows f WHERE f.user_id=:uid AND f.target_id=p.author_id))"
    elif mode == "saved":
        sql += " AND EXISTS(SELECT 1 FROM post_saves s WHERE s.post_id=p.id AND s.user_id=:uid)"
    elif mode == "mine":
        sql += " AND p.author_id=:uid"
    if q.get("author"):
        sql += " AND p.author_id=:author"
        args["author"] = int(q["author"])
    if q.get("q"):
        sql += " AND (p.text LIKE :q ESCAPE '\\' OR p.title LIKE :q ESCAPE '\\' OR p.tags LIKE :q ESCAPE '\\')"
        args["q"] = "%" + q["q"].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    if q.get("kind"):
        sql += " AND p.kind=:kind"
        args["kind"] = q["kind"]
    sql += " ORDER BY p.id DESC LIMIT 60"
    return {"posts": [post_dict(c.con, r, u["id"], u["role"]) for r in c.con.execute(sql, args).fetchall()]}


def save_file(con, owner, f):
    if not isinstance(f, dict):
        return None
    name = os.path.basename(str(f.get("name") or "file"))[:120]
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in FILE_EXT:
        raise ApiError(400, "Loại file không được hỗ trợ (cho phép: " + ", ".join(sorted(FILE_EXT)) + ")")
    try:
        raw = base64.b64decode(f.get("data") or "", validate=True)
    except Exception:
        raise ApiError(400, "File tải lên không hợp lệ")
    if not raw or len(raw) > 20 * 1024 * 1024:
        raise ApiError(400, "File tối đa 20 MB")
    path = secrets.token_hex(16) + "." + ext
    with open(os.path.join(db.UPLOAD_DIR, path), "wb") as fh:
        fh.write(raw)
    cur = con.execute("INSERT INTO files(owner_id,name,mime,size,path,created_at) VALUES(?,?,?,?,?,?)", (owner, name, FILE_EXT[ext], len(raw), path, db.now()))
    return cur.lastrowid


POST_KINDS = ("Bài viết", "Video bài giảng", "Tài liệu", "Project học tập")


@route("POST", "/api/posts", "any")
def r_post_new(c):
    b, u = c.body, c.user
    kind = b.get("kind") if b.get("kind") in POST_KINDS else "Bài viết"
    if u["role"] in ("student", "parent") and kind not in ("Bài viết", "Project học tập"):
        raise ApiError(403, "Tài khoản của bạn chỉ đăng được Bài viết hoặc Project học tập")
    text = need_str(b, "text", 5000)
    tags = [str(t).strip()[:30] for t in (b.get("tags") or []) if str(t).strip()][:5]
    vis = b.get("visibility") if b.get("visibility") in POST_VIS else "Công khai"
    shares = []
    if vis == "Riêng tư":
        if u["role"] not in TEACHER_ROLES:
            raise ApiError(403, "Chỉ giáo viên mới đăng được bài riêng tư")
        shares = clean_shares(c.con, u, b)
        if not shares:
            raise ApiError(400, "Bài riêng tư cần chia sẻ cho ít nhất một lớp hoặc một người")
    ups = post_uploads(b)
    if len(ups) > POST_MAX_FILES:
        raise ApiError(400, f"Mỗi bài đăng tối đa {POST_MAX_FILES} tệp")
    fids = [save_file(c.con, u["id"], f) for f in ups]
    cur = c.con.execute("INSERT INTO posts(author_id,kind,title,text,tags,visibility,file_id,created_at) VALUES(?,?,?,?,?,?,?,?)",
                        (u["id"], kind, need_str(b, "title", 120, False), text, json.dumps(tags, ensure_ascii=False), vis, fids[0] if fids else None, db.now()))
    for k, fid in enumerate(fids):
        c.con.execute("INSERT INTO post_files(post_id, file_id, ord) VALUES(?,?,?)", (cur.lastrowid, fid, k))
    set_shares(c.con, cur.lastrowid, shares)
    return {"id": cur.lastrowid}


@route("POST", "/api/bank/source", TEACHER_ROLES)
def r_bank_source(c):
    """Lưu file đề gốc khi import (câu hỏi giữ mã file + số trang để giáo viên mở lại đối chiếu đáp án). Chỉ chủ file / quản trị xem được."""
    fid = save_file(c.con, c.user["id"], c.body.get("file"))
    if not fid:
        raise ApiError(400, "Thiếu file")
    return {"id": fid}


@route("POST", "/api/web/fetch", TEACHER_ROLES)
def r_web_fetch(c):
    """Lấy đề từ trang web: máy chủ tải đúng link giáo viên nhập (chống SSRF trong webfetch) và trả về văn bản phần nội dung chính
    để trình duyệt chạy bộ import đề như với file .txt. Không lưu gì; không gửi thông tin người dùng tới trang web."""
    key = f"web:{c.user['id']}"
    wait = web_limiter.blocked(key)
    if wait:
        raise ApiError(429, f"Bạn lấy quá nhiều trang trong thời gian ngắn — thử lại sau {wait} giây")
    web_limiter.fail(key)   # đếm mọi lần lấy (không chỉ lần lỗi)
    try:
        final, page = webfetch.fetch(c.body.get("url"))
    except webfetch.FetchError as e:
        raise ApiError(400, str(e))
    res = webfetch.extract(page, final)
    if len(res["text"]) < 40:
        raise ApiError(400, "Trang không có nội dung chữ đọc được (có thể trang tải nội dung bằng JavaScript hoặc yêu cầu đăng nhập)")
    return {**res, "url": final, "text": res["text"][:400_000]}


# ---------- Cào đề: quét trang nguồn → đề vào hàng chờ duyệt → giáo viên chấp nhận vào Kho đề ----------
CRAWL_FIELDS = "id, subject, grade, cat, title, page_url, file_url, kind, status, exam_key, n_questions, n_noans, lib_id, error, created_at, updated_at"


def crawl_item_dict(r):
    d = {k: r[k] for k in r.keys() if k in CRAWL_FIELDS.replace(" ", "").split(",")}
    d["cat_name"] = crawl.cat_name(r["cat"])
    return d


def crawl_get_item(con, user, iid):
    r = con.execute("SELECT * FROM crawl_items WHERE id=? AND owner_id=?", (iid, user["id"])).fetchone()
    if not r:
        raise ApiError(404, "Không tìm thấy đề đã cào")
    return r


def crawl_source_url(url):
    if not isinstance(url, str) or not url.strip() or len(url.strip()) > 500:
        raise ApiError(400, "Link trang nguồn không hợp lệ (tối đa 500 ký tự)")
    url = url.strip()
    u = urllib.parse.urlsplit(url)
    if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password:
        raise ApiError(400, "Chỉ nhận link bắt đầu bằng http:// hoặc https://")
    try:
        port = u.port
    except ValueError:
        raise ApiError(400, "Link không hợp lệ")
    if port not in (None, 80, 443):
        raise ApiError(400, "Chỉ nhận link ở cổng chuẩn")
    if not ref_public_host(u.hostname):
        raise ApiError(400, "Không nhận link tới máy trong mạng nội bộ")
    return urllib.parse.urlunsplit((u.scheme, u.netloc, u.path, u.query, ""))


def crawl_args(body):
    subject = need_str(body, "subject", 40)
    grade = str(body.get("grade") or "").strip()
    if grade not in ("6", "7", "8", "9", "10", "11", "12"):
        raise ApiError(400, "Khối phải từ 6 đến 12")
    cat = need_str(body, "cat", 20)
    if not crawl.cat_ok(cat, grade):
        raise ApiError(400, "Danh mục không áp dụng cho khối này")
    return subject, grade, cat


@route("GET", "/api/crawl/meta", TEACHER_ROLES)
def r_crawl_meta(c):
    subject, grade = str(c.query.get("subject") or "").strip(), str(c.query.get("grade") or "").strip()
    where, args = [], []
    for col, v in (("subject", subject), ("grade", grade)):
        if v:
            where.append(f"{col}=?")
            args.append(v)
    rows = c.con.execute(f"SELECT id, subject, grade, cat, url FROM crawl_sources{' WHERE ' + ' AND '.join(where) if where else ''} ORDER BY id", args).fetchall()
    return {"cats": crawl.CATS, "subjects": crawl.SUBJECTS, "sources": [dict(r) for r in rows], "can_manage": c.user["role"] == "admin"}


@route("POST", "/api/crawl/sources", ("admin",))
def r_crawl_source_add(c):
    subject, grade, cat = crawl_args(c.body)
    url = crawl_source_url(c.body.get("url"))
    if c.con.execute("SELECT 1 FROM crawl_sources WHERE subject=? AND grade=? AND cat=? AND url=?", (subject, grade, cat, url)).fetchone():
        raise ApiError(409, "Trang nguồn này đã có")
    cur = c.con.execute("INSERT INTO crawl_sources(subject,grade,cat,url,created_by,created_at) VALUES(?,?,?,?,?,?)", (subject, grade, cat, url, c.user["id"], db.now()))
    audit(c.con, c.user["id"], "crawl.source.add", f"{subject} {grade} {cat} {url}")
    return {"id": cur.lastrowid}


@route("DELETE", r"/api/crawl/sources/(\d+)", ("admin",))
def r_crawl_source_del(c):
    r = c.con.execute("SELECT * FROM crawl_sources WHERE id=?", (int(c.p[0]),)).fetchone()
    if not r:
        raise ApiError(404, "Không tìm thấy trang nguồn")
    c.con.execute("DELETE FROM crawl_sources WHERE id=?", (r["id"],))
    audit(c.con, c.user["id"], "crawl.source.del", f"{r['subject']} {r['grade']} {r['cat']} {r['url']}")
    return {"ok": True}


@route("POST", "/api/crawl/scan", TEACHER_ROLES)
def r_crawl_scan(c):
    subject, grade, cat = crawl_args(c.body)
    limit = need_int(c.body, "limit", 1, 10, 5)
    srcs = c.con.execute("SELECT * FROM crawl_sources WHERE subject=? AND grade=? AND cat=? ORDER BY id", (subject, grade, cat)).fetchall()
    if not srcs:
        raise ApiError(400, "Chưa có trang nguồn cho danh mục này — quản trị viên thêm ở mục Nguồn")
    key = f"crawl-scan:{c.user['id']}"
    wait = crawl_scan_limiter.blocked(key)
    if wait:
        raise ApiError(429, f"Bạn cào đề quá nhiều lần trong thời gian ngắn — thử lại sau {wait} giây")
    crawl_scan_limiter.fail(key)
    c.con.commit()
    ids, pages, notes, more = crawl.scan(c.con, c.user["id"], srcs, subject, grade, cat, limit, db.now())
    rows = c.con.execute(f"SELECT {CRAWL_FIELDS} FROM crawl_items WHERE owner_id=? AND id IN ({','.join('?' * len(ids)) or 'NULL'}) ORDER BY id", [c.user["id"], *ids]).fetchall()
    audit(c.con, c.user["id"], "crawl.scan", f"{subject} {grade} {cat}: {len(ids)} đề mới")
    return {"items": [crawl_item_dict(r) for r in rows], "new": len(ids), "scanned_pages": pages, "notes": notes, "more": more}


@route("POST", "/api/crawl/add", TEACHER_ROLES)
def r_crawl_add(c):
    """Giáo viên tự dán link bài đề (hoặc link file PDF/Word/Google Drive): mỗi dòng một link, tối đa 10."""
    subject, grade, cat = crawl_args(c.body)
    urls = c.body.get("urls")
    if not isinstance(urls, list) or not urls or len(urls) > 10:
        raise ApiError(400, "Hãy dán từ 1 đến 10 link")
    clean = []
    for u in urls:
        v = crawl_source_url(u)
        if v not in clean:
            clean.append(v)
    key = f"crawl-scan:{c.user['id']}"
    wait = crawl_scan_limiter.blocked(key)
    if wait:
        raise ApiError(429, f"Bạn cào quá nhiều lần trong thời gian ngắn — thử lại sau {wait} giây")
    crawl_scan_limiter.fail(key)
    c.con.commit()
    ids, notes = crawl.add_links(c.con, c.user["id"], subject, grade, cat, clean, db.now())
    rows = c.con.execute(f"SELECT {CRAWL_FIELDS} FROM crawl_items WHERE owner_id=? AND id IN ({','.join('?' * len(ids)) or 'NULL'}) ORDER BY id", [c.user["id"], *ids]).fetchall()
    audit(c.con, c.user["id"], "crawl.add", f"{subject} {grade} {cat}: {len(ids)} đề từ {len(clean)} link")
    return {"items": [crawl_item_dict(r) for r in rows], "new": len(ids), "notes": notes}


@route("GET", "/api/crawl/items", TEACHER_ROLES)
def r_crawl_items(c):
    status = str(c.query.get("status") or "").strip()
    where, args = ["owner_id=?"], [c.user["id"]]
    if status:
        where.append("status=?")
        args.append(status)
    rows = c.con.execute(f"SELECT {CRAWL_FIELDS} FROM crawl_items WHERE {' AND '.join(where)} ORDER BY id DESC LIMIT 300", args).fetchall()
    return {"items": [crawl_item_dict(r) for r in rows]}


def crawl_file_name(title, ext):
    base = re.sub(r"[\\/:*?\"<>|\s]+", " ", title or "de").strip()[:80] or "de"
    return urllib.parse.quote(base + ext)


@route("GET", r"/api/crawl/items/(\d+)/file", TEACHER_ROLES)
def r_crawl_item_file(c):
    it = crawl_get_item(c.con, c.user, int(c.p[0]))
    if it["status"] == "manual":
        raise ApiError(400, crawl.MANUAL_MSG)
    if it["status"] not in ("found", "failed"):
        raise ApiError(400, "Đề này đã được xử lý — xóa dòng rồi cào lại nếu muốn tải lại")
    key = f"crawl-file:{c.user['id']}"
    wait = crawl_file_limiter.blocked(key)
    if wait:
        raise ApiError(429, f"Bạn tải quá nhiều file trong thời gian ngắn — thử lại sau {wait} giây")
    crawl_file_limiter.fail(key)
    c.con.commit()
    try:
        kind, data, ext = crawl.download(it["kind"], it["file_url"], it["page_url"])
    except webfetch.FetchError as e:
        msg = str(e)[:300]
        c.con.execute("UPDATE crawl_items SET status='failed', error=?, updated_at=? WHERE id=?", (msg, db.now(), it["id"]))
        c.con.commit()
        raise ApiError(400, msg)
    h = hashlib.sha256(data).hexdigest()
    dup = c.con.execute("SELECT id FROM crawl_items WHERE owner_id=? AND id<>? AND file_hash=? AND status IN ('imported','accepted') ORDER BY id LIMIT 1",
                        (c.user["id"], it["id"], h)).fetchone()
    if dup:
        msg = f"Trùng đề đã có (#{dup['id']})"
        c.con.execute("UPDATE crawl_items SET status='rejected', error=?, file_hash=?, updated_at=? WHERE id=?", (msg, h, db.now(), it["id"]))
        c.con.commit()
        raise ApiError(409, msg)
    c.con.execute("UPDATE crawl_items SET file_hash=?, error='', updated_at=? WHERE id=?", (h, db.now(), it["id"]))
    ctype = "application/pdf" if kind == "pdf" else "text/plain; charset=utf-8"
    return Raw(200, {"Content-Type": ctype, "X-File-Name": crawl_file_name(it["title"], ext), "Cache-Control": "no-store",
                     "Access-Control-Expose-Headers": "X-File-Name"}, data)


@route("PATCH", r"/api/crawl/items/(\d+)", TEACHER_ROLES)
def r_crawl_item_patch(c):
    it = crawl_get_item(c.con, c.user, int(c.p[0]))
    st, cur = need_str(c.body, "status", 20), it["status"]
    ts = db.now()
    if st == "imported":
        if cur not in ("found", "failed", "manual"):
            raise ApiError(400, "Chỉ đề chưa nhập hoặc bị lỗi mới chuyển sang đã nhập được")
        key = need_str(c.body, "exam_key", 80)
        nq, nn = need_int(c.body, "n_questions", 0, 100000), need_int(c.body, "n_noans", 0, 100000, 0)
        c.con.execute("UPDATE crawl_items SET status='imported', exam_key=?, n_questions=?, n_noans=?, error='', updated_at=? WHERE id=?", (key, nq, nn, ts, it["id"]))
    elif st == "failed":
        if cur not in ("found", "imported", "failed"):
            raise ApiError(400, "Không đặt được trạng thái lỗi cho đề ở trạng thái này")
        c.con.execute("UPDATE crawl_items SET status='failed', error=?, updated_at=? WHERE id=?", (need_str(c.body, "error", 300), ts, it["id"]))
    elif st == "rejected":
        if cur == "accepted":
            raise ApiError(400, "Đề đã vào Kho đề — hãy xóa ở Kho đề nếu không dùng nữa")
        c.con.execute("UPDATE crawl_items SET status='rejected', updated_at=? WHERE id=?", (ts, it["id"]))
    elif st == "accepted":
        if cur != "imported":
            raise ApiError(400, "Chỉ đề đã nhập mới chấp nhận được")
        lid = need_int(c.body, "lib_id", 1)
        if not c.con.execute("SELECT 1 FROM library WHERE id=? AND owner_id=?", (lid, c.user["id"])).fetchone():
            raise ApiError(404, "Không tìm thấy đề trong kho")
        c.con.execute("UPDATE crawl_items SET status='accepted', lib_id=?, updated_at=? WHERE id=?", (lid, ts, it["id"]))
    elif st == "found":
        if cur != "failed":
            raise ApiError(400, "Chỉ đề bị lỗi mới thử lại được")
        c.con.execute("UPDATE crawl_items SET status='found', error='', updated_at=? WHERE id=?", (ts, it["id"]))
    else:
        raise ApiError(400, "Trạng thái không hợp lệ")
    audit(c.con, c.user["id"], "crawl.item", f"#{it['id']} {cur}→{st}")
    return crawl_item_dict(c.con.execute("SELECT * FROM crawl_items WHERE id=?", (it["id"],)).fetchone())


@route("DELETE", r"/api/crawl/items/(\d+)", TEACHER_ROLES)
def r_crawl_item_del(c):
    it = crawl_get_item(c.con, c.user, int(c.p[0]))
    c.con.execute("DELETE FROM crawl_items WHERE id=?", (it["id"],))
    return {"ok": True}


# ---------- Tài liệu tham khảo: kho link giáo viên ghim / học sinh đề xuất (máy chủ chỉ lưu link, không tải link, không gọi ra ngoài) ----------
REFS_ROLES = ("admin", "teacher", "student")
REF_STUDENT_PLATFORMS = ("youtube", "tiktok", "facebook")
REF_FIELDS = "id, url, platform, title, author, subject, grade, topic, note, status, created_at, suggested_by"
REF_TRACKING = {"fbclid", "_r", "_t", "is_from_webapp"}


def ref_host_is(host, dom):
    return host == dom or host.endswith("." + dom)


def ref_normalize(url):
    """https, bỏ tham số theo dõi (utm_*, fbclid, _r, _t, is_from_webapp), bỏ #fragment và dấu / thừa cuối đường dẫn."""
    u = urllib.parse.urlsplit(url.strip())
    q = [(k, v) for k, v in urllib.parse.parse_qsl(u.query, keep_blank_values=True) if not k.lower().startswith("utm_") and k.lower() not in REF_TRACKING]
    return urllib.parse.urlunsplit(("https", u.netloc.lower(), u.path if u.path == "/" else u.path.rstrip("/"), urllib.parse.urlencode(q), ""))


def ref_platform(url):
    h = (urllib.parse.urlsplit(url).hostname or "").lower()
    if ref_host_is(h, "youtube.com") or h == "youtu.be":
        return "youtube"
    if ref_host_is(h, "tiktok.com"):
        return "tiktok"
    if ref_host_is(h, "facebook.com") or h == "fb.watch" or ref_host_is(h, "fb.com"):
        return "facebook"
    return "web"


def ref_yt_id(url):
    u = urllib.parse.urlsplit(url)
    h = (u.hostname or "").lower()
    m = None
    if h == "youtu.be":
        m = re.match(r"^/([\w-]{11})$", u.path)
    elif ref_host_is(h, "youtube.com"):
        m = re.match(r"^/(?:embed|shorts|live)/([\w-]{11})$", u.path)
        v = urllib.parse.parse_qs(u.query).get("v")
        if not m and u.path == "/watch" and v and re.fullmatch(r"[\w-]{11}", v[0]):
            return v[0]
    return m.group(1) if m else None


def ref_public_host(host):
    """Chỉ kiểm tra cú pháp tên máy (không phân giải DNS, vì máy chủ không tải link): chặn localhost, tên nội bộ và IP không công cộng."""
    import ipaddress
    host = host.rstrip(".").lower()
    try:
        ip = ipaddress.ip_address(host.strip("[]"))
        return ip.is_global and not ip.is_multicast
    except ValueError:
        pass
    return "." in host and not host.endswith((".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".intranet")) and host != "localhost"


def ref_check_url(url, student):
    """Chuẩn hóa + kiểm tra link ghim/đề xuất. Trả (url, platform). Học sinh: chỉ youtube/tiktok/facebook. Giáo viên: host công cộng bất kỳ."""
    if not isinstance(url, str) or not url.strip() or len(url) > 1000:
        raise ApiError(400, "Link không hợp lệ")
    u = urllib.parse.urlsplit(url.strip())
    if u.scheme != "https" or not u.hostname or u.username or u.password:
        raise ApiError(400, "Chỉ nhận link bắt đầu bằng https://")
    try:
        port = u.port
    except ValueError:
        raise ApiError(400, "Link không hợp lệ")
    if port not in (None, 443):
        raise ApiError(400, "Chỉ nhận link ở cổng chuẩn")
    if not ref_public_host(u.hostname):
        raise ApiError(400, "Không nhận link tới máy trong mạng nội bộ")
    url = ref_normalize(url)
    plat = ref_platform(url)
    if student and plat not in REF_STUDENT_PLATFORMS:
        raise ApiError(400, "Chỉ nhận link YouTube, TikTok hoặc Facebook")
    return url, plat


def ref_dict(r, mine_uid=None, names=None):
    d = {"id": r["id"], "url": r["url"], "platform": r["platform"], "title": r["title"], "author": r["author"],
         "subject": r["subject"], "grade": r["grade"], "topic": r["topic"], "note": r["note"], "status": r["status"], "created_at": r["created_at"]}
    if r["platform"] == "youtube":
        d["yt_id"] = ref_yt_id(r["url"])
    if mine_uid is not None:
        d["mine"] = r["suggested_by"] == mine_uid
    if names is not None and r["suggested_by"]:
        d["suggested_by_name"], d["suggested_by_class"] = names.get(r["suggested_by"], ("", ""))
    return d


def ref_grade(v):
    v = "" if v is None else str(v).strip()
    if v and (not v.isdigit() or not 1 <= int(v) <= 12):
        raise ApiError(400, "Khối phải từ 1 đến 12")
    return v


@route("GET", "/api/refs/links", REFS_ROLES)
def r_refs_links(c):
    qs = c.query
    subject, grade, topic, status = (str(qs.get(k) or "").strip() for k in ("subject", "grade", "topic", "status"))
    where, args = [], []
    student = c.user["role"] == "student"
    if student:
        owner = my_class(c)["owner_id"]
        where.append("((owner_id=? AND status='pinned') OR suggested_by=?)")
        args += [owner, c.user["id"]]
    else:
        where.append("owner_id=?")
        args.append(c.user["id"])
    for col, v in (("subject", subject), ("grade", grade), ("status", status)):
        if v:
            where.append(f"{col}=?")
            args.append(v)
    rows = c.con.execute(f"SELECT {REF_FIELDS} FROM ref_links WHERE {' AND '.join(where)} ORDER BY id DESC LIMIT 1000", args).fetchall()
    topics = sorted({r["topic"] for r in rows if r["topic"]})
    if topic:
        rows = [r for r in rows if r["topic"] == topic]
    names = None
    if not student:
        ids = {r["suggested_by"] for r in rows if r["suggested_by"]}
        names = {}
        for i in ids:
            u = c.con.execute("SELECT u.name, k.name AS cn FROM users u LEFT JOIN classes k ON k.id=u.class_id WHERE u.id=?", (i,)).fetchone()
            names[i] = (u["name"], u["cn"] or "") if u else ("", "")
    return {"items": [ref_dict(r, c.user["id"] if student else None, names) for r in rows], "topics": topics}


@route("POST", "/api/refs/links", REFS_ROLES)
def r_refs_link_add(c):
    b = c.body
    student = c.user["role"] == "student"
    url, plat = ref_check_url(b.get("url"), student)
    if student:
        owner = my_class(c)["owner_id"]
        if c.con.execute("SELECT COUNT(*) FROM ref_links WHERE suggested_by=? AND status='suggested'", (c.user["id"],)).fetchone()[0] >= 20:
            raise ApiError(400, "Bạn đang có 20 đề xuất chờ duyệt — hãy đợi thầy cô duyệt bớt")
    else:
        owner = c.user["id"]
    if c.con.execute("SELECT 1 FROM ref_links WHERE owner_id=? AND url=?", (owner, url)).fetchone():
        raise ApiError(409, "Link này đã có trong kho")
    t = db.now()
    cur = c.con.execute(
        "INSERT INTO ref_links(owner_id,suggested_by,url,platform,title,author,subject,grade,topic,note,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (owner, c.user["id"] if student else None, url, plat, need_str(b, "title", 300, False), need_str(b, "author", 200, False), need_str(b, "subject", 40, False), ref_grade(b.get("grade")), need_str(b, "topic", 80, False),
         need_str(b, "note", 500, False), "suggested" if student else "pinned", t, t))
    audit(c.con, c.user["id"], "ref_suggest" if student else "ref_pin", f"{plat} #{cur.lastrowid}")
    return {"id": cur.lastrowid, "status": "suggested" if student else "pinned", "platform": plat}


def ref_get_owned(c, rid):
    r = c.con.execute("SELECT * FROM ref_links WHERE id=?", (rid,)).fetchone()
    if not r or (r["owner_id"] != c.user["id"] and c.user["role"] != "admin"):
        raise ApiError(404, "Không tìm thấy link")
    return r


@route("PATCH", r"/api/refs/links/(\d+)", TEACHER_ROLES)
def r_refs_link_edit(c):
    r = ref_get_owned(c, int(c.p[0]))
    b = c.body
    status = b.get("status", r["status"])
    if status not in ("pinned", "rejected"):
        raise ApiError(400, "Trạng thái không hợp lệ")
    f = {k: (need_str(b, k, n, False) if k in b else r[k]) for k, n in (("title", 300), ("subject", 40), ("topic", 80), ("note", 500))}
    grade = ref_grade(b.get("grade")) if "grade" in b else r["grade"]
    c.con.execute("UPDATE ref_links SET status=?, title=?, subject=?, grade=?, topic=?, note=?, updated_at=? WHERE id=?",
                  (status, f["title"], f["subject"], grade, f["topic"], f["note"], db.now(), r["id"]))
    if status != r["status"]:
        audit(c.con, c.user["id"], "ref_review", f"#{r['id']} {r['status']}→{status}")
    return {"ok": True, "id": r["id"], "status": status}


@route("DELETE", r"/api/refs/links/(\d+)", REFS_ROLES)
def r_refs_link_del(c):
    rid = int(c.p[0])
    if c.user["role"] == "student":
        r = c.con.execute("SELECT id FROM ref_links WHERE id=? AND suggested_by=? AND status='suggested'", (rid, c.user["id"])).fetchone()
        if not r:
            raise ApiError(404, "Không tìm thấy đề xuất (chỉ xóa được đề xuất của bạn đang chờ duyệt)")
    else:
        ref_get_owned(c, rid)
    c.con.execute("DELETE FROM ref_links WHERE id=?", (rid,))
    audit(c.con, c.user["id"], "ref_delete", f"#{rid}")
    return {"ok": True}


@route("GET", "/api/share-targets", TEACHER_ROLES)
def r_share_targets(c):
    return share_targets(c.con, c.user)


@route("PATCH", r"/api/posts/(\d+)", "any")
def r_post_edit(c):
    """Sửa bài: nội dung (tiêu đề, văn bản, thẻ) và/hoặc quyền xem (công khai / riêng tư, chia sẻ cho lớp hoặc người cụ thể). Chỉ tác giả hoặc quản trị."""
    p = c.con.execute("SELECT * FROM posts WHERE id=?", (int(c.p[0]),)).fetchone()
    if not p or (p["author_id"] != c.user["id"] and c.user["role"] != "admin"):
        raise ApiError(404, "Không tìm thấy bài đăng")
    b = c.body
    if any(k in b for k in ("text", "title", "tags", "keep_files", "files")):
        text = need_str(b, "text", 5000) if "text" in b else p["text"]
        title = need_str(b, "title", 120, False) if "title" in b else p["title"]
        tags = [str(t).strip()[:30] for t in (b.get("tags") or []) if str(t).strip()][:5] if "tags" in b else json.loads(p["tags"] or "[]")
        c.con.execute("UPDATE posts SET title=?, text=?, tags=? WHERE id=?", (title, text, json.dumps(tags, ensure_ascii=False), p["id"]))
        if "keep_files" in b or "files" in b:   # ảnh / tệp: giữ các tệp cũ trong keep_files (theo thứ tự), bỏ tệp còn lại, thêm tệp mới vào cuối
            old = [f["id"] for f in post_files(c.con, p["id"])]
            keep = b.get("keep_files", old)
            if not isinstance(keep, list) or any(isinstance(x, bool) or not isinstance(x, int) for x in keep):
                raise ApiError(400, "Danh sách tệp giữ lại không hợp lệ")
            keep = [x for x in dict.fromkeys(keep) if x in old]
            ups = post_uploads(b)
            if len(keep) + len(ups) > POST_MAX_FILES:
                raise ApiError(400, f"Mỗi bài đăng tối đa {POST_MAX_FILES} tệp")
            for fid in old:
                if fid not in keep:
                    remove_file(c.con, fid)
            fids = keep + [save_file(c.con, p["author_id"], f) for f in ups]
            c.con.execute("DELETE FROM post_files WHERE post_id=?", (p["id"],))
            for k, fid in enumerate(fids):
                c.con.execute("INSERT INTO post_files(post_id, file_id, ord) VALUES(?,?,?)", (p["id"], fid, k))
            c.con.execute("UPDATE posts SET file_id=? WHERE id=?", (fids[0] if fids else None, p["id"]))
        audit(c.con, c.user["id"], "post_edit", f"#{p['id']}")
        if "visibility" not in b:
            return {"ok": True}
    vis = b.get("visibility")
    if vis not in POST_VIS:
        raise ApiError(400, "Quyền xem không hợp lệ")
    if vis == "Riêng tư":
        author = c.con.execute("SELECT * FROM users WHERE id=?", (p["author_id"],)).fetchone()
        if author["role"] not in TEACHER_ROLES:
            raise ApiError(403, "Chỉ giáo viên mới có bài riêng tư")
        shares = clean_shares(c.con, c.user if c.user["id"] == p["author_id"] else author, b)
        if not shares:
            raise ApiError(400, "Bài riêng tư cần chia sẻ cho ít nhất một lớp hoặc một người")
    else:
        shares = []
    c.con.execute("UPDATE posts SET visibility=? WHERE id=?", (vis, p["id"]))
    set_shares(c.con, p["id"], shares)
    audit(c.con, c.user["id"], "post_visibility", f"#{p['id']} → {vis}" + (f" ({len(shares)} nơi)" if shares else ""))
    return {"ok": True}


@route("DELETE", r"/api/posts/(\d+)", "any")
def r_post_del(c):
    p = c.con.execute("SELECT * FROM posts WHERE id=?", (int(c.p[0]),)).fetchone()
    if not p or (p["author_id"] != c.user["id"] and c.user["role"] != "admin"):
        raise ApiError(404, "Không tìm thấy bài đăng")
    for fid in set([f["id"] for f in post_files(c.con, p["id"])] + ([p["file_id"]] if p["file_id"] else [])):
        remove_file(c.con, fid)
    for t in ("post_likes", "post_saves", "comments", "post_shares", "post_files"):
        c.con.execute(f"DELETE FROM {t} WHERE post_id=?", (p["id"],))
    c.con.execute("DELETE FROM posts WHERE id=?", (p["id"],))
    return {"ok": True}


def visible_post(c, pid):
    """Bài đăng mà người dùng xem được (công khai, của mình, hoặc được chia sẻ); không thì 404 như thể bài không tồn tại."""
    r = c.con.execute("SELECT p.* FROM posts p WHERE p.id=:pid AND " + post_visible_sql(c.user), {"pid": pid, **post_vis_args(c.user)}).fetchone()
    if not r:
        raise ApiError(404, "Không tìm thấy bài đăng")
    return r


def toggle(c, table, pid):
    visible_post(c, pid)
    cur = c.con.execute(f"DELETE FROM {table} WHERE post_id=? AND user_id=?", (pid, c.user["id"]))
    on = cur.rowcount == 0
    if on:
        c.con.execute(f"INSERT INTO {table}(post_id,user_id) VALUES(?,?)", (pid, c.user["id"]))
    return on


@route("POST", r"/api/posts/(\d+)/like", "any")
def r_like(c):
    on = toggle(c, "post_likes", int(c.p[0]))
    return {"on": on, "count": c.con.execute("SELECT COUNT(*) n FROM post_likes WHERE post_id=?", (int(c.p[0]),)).fetchone()["n"]}


@route("POST", r"/api/posts/(\d+)/save", "any")
def r_save(c):
    return {"on": toggle(c, "post_saves", int(c.p[0]))}


@route("GET", r"/api/posts/(\d+)/comments", "any")
def r_comments(c):
    visible_post(c, int(c.p[0]))
    rows = c.con.execute("SELECT m.*, u.name uname, u.role urole FROM comments m JOIN users u ON u.id=m.user_id WHERE m.post_id=? ORDER BY m.id", (int(c.p[0]),)).fetchall()
    pa = c.con.execute("SELECT author_id FROM posts WHERE id=?", (int(c.p[0]),)).fetchone()
    own_post = bool(pa) and pa["author_id"] == c.user["id"]
    return {"comments": [{"id": r["id"], "text": r["text"], "name": r["uname"], "role": r["urole"], "at": r["created_at"], "mine": r["user_id"] == c.user["id"],
                          "can_del": r["user_id"] == c.user["id"] or own_post or c.user["role"] == "admin"} for r in rows]}


@route("POST", r"/api/posts/(\d+)/comments", "any")
def r_comment_new(c):
    visible_post(c, int(c.p[0]))
    c.con.execute("INSERT INTO comments(post_id,user_id,text,created_at) VALUES(?,?,?,?)", (int(c.p[0]), c.user["id"], need_str(c.body, "text", 600), db.now()))
    return {"ok": True}


@route("DELETE", r"/api/comments/(\d+)", "any")
def r_comment_del(c):
    m = c.con.execute("SELECT m.*, p.author_id pauthor FROM comments m JOIN posts p ON p.id=m.post_id WHERE m.id=?", (int(c.p[0]),)).fetchone()
    if not m or (c.user["id"] not in (m["user_id"], m["pauthor"]) and c.user["role"] != "admin"):
        raise ApiError(404, "Không tìm thấy bình luận")
    c.con.execute("DELETE FROM comments WHERE id=?", (m["id"],))
    return {"ok": True}


@route("POST", r"/api/follow/(\d+)", "any")
def r_follow(c):
    tid = int(c.p[0])
    if tid == c.user["id"] or not c.con.execute("SELECT 1 FROM users WHERE id=? AND active=1", (tid,)).fetchone():
        raise ApiError(400, "Không thể theo dõi tài khoản này")
    cur = c.con.execute("DELETE FROM follows WHERE user_id=? AND target_id=?", (c.user["id"], tid))
    on = cur.rowcount == 0
    if on:
        c.con.execute("INSERT INTO follows(user_id,target_id) VALUES(?,?)", (c.user["id"], tid))
    return {"on": on}


@route("GET", r"/api/files/(\d+)", "any")
def r_file(c):
    f = c.con.execute("SELECT * FROM files WHERE id=?", (int(c.p[0]),)).fetchone()
    if not f:
        raise ApiError(404, "Không có file")
    if f["owner_id"] != c.user["id"] and c.user["role"] != "admin":
        ok = c.con.execute("SELECT 1 FROM posts p WHERE (p.file_id=:fid OR EXISTS(SELECT 1 FROM post_files pf WHERE pf.post_id=p.id AND pf.file_id=:fid)) AND " + post_visible_sql(c.user), {"fid": f["id"], **post_vis_args(c.user)}).fetchone()
        if not ok:
            raise ApiError(404, "Không có file")
    p = os.path.join(db.UPLOAD_DIR, os.path.basename(f["path"]))
    if not os.path.isfile(p):
        raise ApiError(404, "File đã bị xóa")
    with open(p, "rb") as fh:
        body = fh.read()
    disp = "inline" if f["mime"] in INLINE_MIME else "attachment"
    fname = urllib.parse.quote(f["name"])
    return Raw(200, {"Content-Type": f["mime"], "Content-Disposition": f"{disp}; filename*=UTF-8''{fname}", "Cache-Control": "private, max-age=3600"}, body)


@route("GET", "/api/directory/teachers", "any")
def r_directory(c):
    rows = c.con.execute("SELECT id,name,subject,bio FROM users WHERE role IN ('teacher','admin') AND active=1 ORDER BY name").fetchall()
    out = []
    for r in rows:
        out.append({"id": r["id"], "name": r["name"], "subject": r["subject"], "bio": r["bio"],
                    "followers": c.con.execute("SELECT COUNT(*) n FROM follows WHERE target_id=?", (r["id"],)).fetchone()["n"],
                    "posts": c.con.execute("SELECT COUNT(*) n FROM posts WHERE author_id=? AND visibility='Công khai'", (r["id"],)).fetchone()["n"],
                    "followed": bool(c.con.execute("SELECT 1 FROM follows WHERE user_id=? AND target_id=?", (c.user["id"], r["id"])).fetchone())})
    return {"teachers": out}


@route("GET", r"/api/users/(\d+)/public", "any")
def r_public_profile(c):
    r = c.con.execute("SELECT id,name,role,subject,bio FROM users WHERE id=? AND active=1 AND (role IN ('teacher','admin') OR id=?)", (int(c.p[0]), c.user["id"])).fetchone()
    if not r:
        raise ApiError(404, "Không tìm thấy")
    return {"user": dict(r), "followers": c.con.execute("SELECT COUNT(*) n FROM follows WHERE target_id=?", (r["id"],)).fetchone()["n"],
            "followed": bool(c.con.execute("SELECT 1 FROM follows WHERE user_id=? AND target_id=?", (c.user["id"], r["id"])).fetchone())}


@route("GET", "/api/server-info", TEACHER_ROLES)
def r_server_info(c):
    """Địa chỉ để máy khác trong mạng (điện thoại, máy học sinh) vào hệ thống — dùng để hiện mã QR đăng nhập."""
    host, port = c.h.server.server_address[:2]
    lan = host not in ("127.0.0.1", "localhost", "::1")
    ips = (lan_addresses() if host in ("0.0.0.0", "", "::") else [host]) if lan else []
    return {"lan": lan, "port": port, "urls": [f"http://{ip}:{port}/login.html" for ip in ips]}


# ---------- HTTP ----------
class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "LBAI"
    protocol_version = "HTTP/1.1"
    set_cookie = None
    session_token = ""

    def log_message(self, fmt, *a):
        if os.environ.get("LBAI_QUIET") != "1":
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % a))

    # --- phản hồi ---
    def _send(self, status, headers, body):
        # Nén gzip phản hồi dạng chữ (JSON, HTML, JS, CSS…): băng thông ra là thứ bị giới hạn (gói free của Render chỉ 5 GB/tháng cho cả workspace)
        ct = headers.get("Content-Type", "")
        if (status == 200 and len(body) > 1024 and "Content-Encoding" not in headers and ct.split(";")[0].strip() in GZIP_TYPES
                and "gzip" in (self.headers.get("Accept-Encoding") or "").lower()):
            body = gzip.compress(body, 6, mtime=0)
            headers = {**headers, "Content-Encoding": "gzip", "Vary": "Accept-Encoding"}
        self.send_response(status)
        for k, v in headers.items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        if self.set_cookie:
            self.send_header("Set-Cookie", self.set_cookie)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, obj):
        self._send(status, {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"}, json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    # --- xử lý ---
    def do_GET(self):
        self._handle()

    do_POST = do_PATCH = do_DELETE = do_PUT = do_GET

    def do_HEAD(self):
        self._handle()

    def _cookie_token(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "sid":
                return v
        return ""

    def _handle(self):
        self.set_cookie = None
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        try:
            if path.startswith("/api/"):
                self._api(path, dict(urllib.parse.parse_qsl(parsed.query)))
            else:
                self._static(path)
        except ApiError as e:
            self._json(e.status, {"error": e.msg})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # không để lộ chi tiết nội bộ cho client
            sys.stderr.write(f"LỖI SERVER {self.command} {path}: {e!r}\n")
            try:
                self._json(500, {"error": "Lỗi hệ thống, vui lòng thử lại"})
            except Exception:
                pass

    def _api(self, path, query):
        method = "GET" if self.command == "HEAD" else self.command
        unsafe = method in ("POST", "PATCH", "DELETE", "PUT")
        body, raw, n = {}, b"", 0
        if unsafe:  # đọc hết nội dung trước để kết nối keep-alive không bị lệch khi trả lỗi
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_UPLOAD:
                self.close_connection = True
                raise ApiError(413, "Dữ liệu gửi lên quá lớn")
            raw = self.rfile.read(n) if n else b""
            # chống CSRF: yêu cầu header tùy biến + Origin phải cùng máy chủ
            if self.headers.get("X-Requested-With") != "fetch":
                raise ApiError(403, "Yêu cầu không hợp lệ")
            origin = self.headers.get("Origin")
            if origin and urllib.parse.urlsplit(origin).netloc != self.headers.get("Host"):
                raise ApiError(403, "Nguồn yêu cầu không hợp lệ")
            if n > MAX_JSON and not (path in ("/api/posts", "/api/img", "/api/photo-exams/img", "/api/answer-photos") or path.startswith("/api/bank") or (method == "PATCH" and path.startswith("/api/posts/"))):
                raise ApiError(413, "Dữ liệu gửi lên quá lớn")
            if raw:
                try:
                    body = json.loads(raw.decode("utf-8"))
                except ValueError:
                    raise ApiError(400, "JSON không hợp lệ")
                if not isinstance(body, dict):
                    raise ApiError(400, "JSON không hợp lệ")
        for m, rx, roles, fn in ROUTES:
            mt = rx.match(path)
            if m == method and mt:
                con = db.connect()
                try:
                    user = None
                    self.session_token = self._cookie_token()
                    if self.session_token:
                        row = con.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1",
                                          (security.token_hash(self.session_token), db.now())).fetchone()
                        user = row
                    if roles is not None:
                        if not user:
                            raise ApiError(401, "Bạn cần đăng nhập")
                        if roles != "any" and user["role"] not in roles:
                            raise ApiError(403, "Bạn không có quyền thực hiện thao tác này")
                    res = fn(Ctx(self, con, user, body, query, mt.groups()))
                    con.commit()
                finally:
                    con.close()
                if isinstance(res, Raw):
                    return self._send(res.status, res.headers, res.body)
                return self._json(200, res)
        raise ApiError(404, "Không tìm thấy API")

    def _static(self, path):
        if self.command not in ("GET", "HEAD"):
            raise ApiError(405, "Phương thức không được hỗ trợ")
        path = urllib.parse.unquote(path)
        if path in ("", "/"):
            path = "/index.html"
        full = os.path.normpath(os.path.join(PUBLIC, path.lstrip("/")))
        if not (full == PUBLIC or full.startswith(PUBLIC + os.sep)):
            raise ApiError(403, "Không có quyền")
        ext = os.path.splitext(full)[1].lower()
        if ext not in STATIC_EXT or not os.path.isfile(full):
            raise ApiError(404, "Không tìm thấy trang")
        # Tệp giao diện: có ETag để trình duyệt hỏi lại và nhận 304 (không kèm nội dung); thư mục vendor (pdf.js, tesseract…) hiếm đổi nên cho giữ 7 ngày;
        # nội dung nén gzip được tính một lần rồi giữ trong bộ nhớ. Trước đây phục vụ `no-store` → mỗi lần mở trang tải lại toàn bộ (~0,5–1 MB).
        stt = os.stat(full)
        key = (stt.st_mtime_ns, stt.st_size)
        ent = STATIC_CACHE.get(full)
        if not ent or ent[0] != key:
            with open(full, "rb") as fh:
                raw = fh.read()
            gz = gzip.compress(raw, 9, mtime=0) if len(raw) > 1024 and STATIC_EXT[ext].split(";")[0].strip() in GZIP_TYPES else None
            ent = STATIC_CACHE[full] = (key, '"' + hashlib.sha1(raw).hexdigest()[:20] + '"', raw, gz)
        _, etag, raw, gz = ent
        cc = "public, max-age=604800" if path.startswith("/vendor/") else "no-cache"
        hd = {"Content-Type": STATIC_EXT[ext], "Cache-Control": cc, "ETag": etag, "Vary": "Accept-Encoding"}
        if (self.headers.get("If-None-Match") or "").strip() == etag:
            return self._send(304, {"ETag": etag, "Cache-Control": cc, "Vary": "Accept-Encoding"}, b"")
        if gz is not None and "gzip" in (self.headers.get("Accept-Encoding") or "").lower():
            return self._send(200, {**hd, "Content-Encoding": "gzip"}, gz)
        self._send(200, hd, raw)


class Server(http.server.ThreadingHTTPServer):
    allow_reuse_address = False
    daemon_threads = True

    def handle_error(self, request, client_address):
        if isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            return  # trình duyệt đóng kết nối giữa chừng: bình thường
        super().handle_error(request, client_address)


def lan_addresses():
    """Các địa chỉ IPv4 của máy này trong mạng nội bộ (để máy khác gõ vào trình duyệt)."""
    import socket
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))   # không gửi gói tin nào, chỉ để hệ điều hành chọn card mạng đang dùng
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        ips.update(socket.gethostbyname_ex(socket.gethostname())[2])
    except OSError:
        pass
    return sorted(i for i in ips if not i.startswith("127."))


def serve(host=None, port=None, open_browser=True, page="index.html"):
    backup.restore_if_needed()   # container mới (chưa có CSDL) → tải bản sao lưu về trước khi mở CSDL
    db.init()
    backup.mark_clean()
    backup.start_loop()
    # Nền tảng đám mây (Render, Railway, Heroku...) cấp cổng qua biến PORT và yêu cầu nghe ở 0.0.0.0 — chỉ dùng đúng cổng đó
    cloud_port = os.environ.get("PORT") if not os.environ.get("LBAI_PORT") else None
    host = host or os.environ.get("LBAI_HOST") or ("0.0.0.0" if cloud_port else "127.0.0.1")
    pref = int(port or os.environ.get("LBAI_PORT") or cloud_port or 5500)
    ports = [pref] if cloud_port else [pref] + [p for p in (5500, 5501, 5502, 3000, 3001, 8090, 8100, 9000, 9100) if p != pref]
    for p in ports:
        try:
            httpd = Server((host, p), Handler)
        except OSError as e:
            print(f"Cổng {p} không dùng được ({getattr(e, 'winerror', e)}), thử cổng khác...")
            continue
        url = f"http://localhost:{p}/{page}"
        print(f"Learning by AI đang chạy tại {url}")
        print(f"Dữ liệu: {db.DATA_DIR}")
        if host != "127.0.0.1":
            print("Server đang mở cho các máy khác CÙNG MẠNG (wifi/LAN). Máy khác mở một trong các địa chỉ sau:")
            for ip in lan_addresses():
                print(f"    http://{ip}:{p}/")
            print("Chú ý: đường truyền chưa mã hóa — chỉ dùng trong mạng tin cậy; ra Internet bắt buộc dùng HTTPS.")
        print("Nhấn Ctrl+C để dừng.")
        if open_browser and os.environ.get("LBAI_NO_BROWSER") != "1":
            threading.Timer(0.8, lambda: webbrowser.open(url)).start()
        def _term(*_):   # SIGTERM (nền tảng tắt/“ngủ” dịch vụ) → thoát vòng lặp êm để còn kịp sao lưu lần cuối
            raise KeyboardInterrupt
        try:
            signal.signal(signal.SIGTERM, _term)
        except (ValueError, OSError):
            pass
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
        r = backup.run_backup()
        if backup.state["enabled"]:
            backup._log("Sao lưu lần cuối:", "xong" if r.get("ok") else r.get("error"))
        return httpd
    print("Không tìm được cổng trống.")
    sys.exit(1)
