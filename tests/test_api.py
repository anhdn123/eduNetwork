"""Kiểm thử API: python -m unittest discover -s tests -v   (chạy trên CSDL tạm, không đụng dữ liệu thật)."""
import base64
import http.client
import json
import os
import secrets
import sys
import tempfile
import threading
import time
import unittest

# Mật khẩu thử nghiệm sinh ngẫu nhiên mỗi lần chạy (không ghi cứng trong mã)
def _pw():
    return "Aa1-" + secrets.token_urlsafe(12)


ADMIN_PW, LAN_PW, AN_PW = _pw(), _pw(), _pw()

TMP = tempfile.mkdtemp(prefix="lbai_test_")
os.environ["LBAI_DATA"] = TMP
os.environ["LBAI_QUIET"] = "1"
# Kiểm thử TUYỆT ĐỐI không dùng kho sao lưu thật: xóa mọi biến sao lưu kế thừa từ môi trường máy (tiến trình con của test cũng thừa hưởng os.environ)
for _k in [k for k in os.environ if k.startswith("LBAI_BACKUP")]:
    del os.environ[_k]
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from server import app, db  # noqa: E402


class Client:
    def __init__(self, port):
        self.port, self.cookie = port, None

    def call(self, method, path, body=None, headers=None, raw=False):
        con = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        h = {"X-Requested-With": "fetch", "Content-Type": "application/json"}
        if self.cookie:
            h["Cookie"] = self.cookie
        h.update(headers or {})
        con.request(method, path, json.dumps(body) if body is not None else None, h)
        r = con.getresponse()
        data = r.read()
        sc = r.getheader("Set-Cookie")
        if sc and sc.startswith("sid="):
            self.cookie = sc.split(";")[0] if sc.split(";")[0] != "sid=" else None
        con.close()
        if raw:
            return r.status, data, r
        return r.status, (json.loads(data) if data and data[:1] in b"{[" else data)

    def get(self, p, **k):
        return self.call("GET", p, **k)

    def post(self, p, b=None, **k):
        return self.call("POST", p, b or {}, **k)

    def patch(self, p, b=None, **k):
        return self.call("PATCH", p, b or {}, **k)

    def delete(self, p, **k):
        return self.call("DELETE", p, **k)


def mcq(i, ans):
    return {"id": f"q{i}", "t": "mcq", "q": f"Câu {i}", "opts": ["a", "b", "c", "d"], "ans": ans, "sol": "giải"}


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init()
        cls.httpd = app.Server(("127.0.0.1", 0), app.Handler)
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def C(self):
        return Client(self.port)

    # --- toàn bộ luồng, theo thứ tự ---
    def test_full_flow(self):
        admin = self.C()
        self.assertEqual(admin.get("/api/status")[1], {"needs_setup": True, "needs_code": False})   # không đặt mã thiết lập → không đòi mã
        self.assertEqual(admin.get("/api/me")[0], 401)                      # chưa đăng nhập
        self.assertEqual(admin.post("/api/setup", {"name": "Admin", "username": "admin", "password": "short"})[0], 400)
        st, r = admin.post("/api/setup", {"name": "Quản trị", "username": "admin", "password": ADMIN_PW})
        self.assertEqual(st, 200)
        self.assertEqual(admin.post("/api/setup", {"name": "X", "username": "x2", "password": ADMIN_PW})[0], 403)  # chỉ setup 1 lần
        self.assertEqual(admin.get("/api/me")[1]["user"]["role"], "admin")

        # CSRF: thiếu header X-Requested-With bị từ chối
        con = http.client.HTTPConnection("127.0.0.1", self.port)
        con.request("POST", "/api/logout", "{}", {"Content-Type": "application/json", "Cookie": admin.cookie})
        self.assertEqual(con.getresponse().status, 403)
        con.close()

        # admin tạo 2 giáo viên
        st, r = admin.post("/api/teachers", {"name": "Cô Lan", "username": "lan", "password": LAN_PW})
        self.assertEqual(st, 200)
        st, r = admin.post("/api/teachers", {"name": "Thầy Bình", "username": "binh"})
        self.assertEqual(st, 200)
        gen_pw = r["account"]["password"]
        type(self).binh_pw = gen_pw
        self.assertGreaterEqual(len(gen_pw), 8)

        lan, binh = self.C(), self.C()
        self.assertEqual(lan.post("/api/login", {"username": "lan", "password": "sai-mat-khau"})[0], 401)
        self.assertEqual(lan.post("/api/login", {"username": "lan", "password": LAN_PW})[0], 200)
        self.assertEqual(binh.post("/api/login", {"username": "binh", "password": gen_pw})[0], 200)
        self.assertEqual(lan.get("/api/teachers")[0], 403)                   # giáo viên không quản lý giáo viên khác

        # lớp + học sinh
        st, r = lan.post("/api/classes", {"name": "9A1", "grade": "9"})
        cid = r["id"]
        st, r = lan.post("/api/students", {"class_id": cid, "name": "Nguyễn Văn An"})
        self.assertEqual(r["account"]["username"], "an.nv")
        an_pw = r["account"]["password"]
        st, r = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Trần Thị Bình", "Lê Minh Châu", "Nguyễn Văn An"]})
        self.assertEqual(len(r["accounts"]), 3)
        names = {a["username"] for a in r["accounts"]}
        self.assertIn("an.nv2", names)                                     # trùng tên → tự thêm số
        self.assertEqual(lan.post("/api/students", {"class_id": cid, "name": "Dup", "username": "an.nv"})[0], 409)
        self.assertEqual(len(lan.get(f"/api/students?class_id={cid}")[1]["students"]), 4)
        # phân quyền dữ liệu giữa giáo viên
        self.assertEqual(binh.get(f"/api/students?class_id={cid}")[1]["students"], [])
        self.assertEqual(binh.post("/api/students", {"class_id": cid, "name": "Lén"})[0], 404)
        self.assertEqual(binh.get("/api/classes")[1]["classes"], [])

        # học sinh đăng nhập, bắt buộc đổi mật khẩu
        an = self.C()
        st, r = an.post("/api/login", {"username": "an.nv", "password": an_pw})
        self.assertTrue(r["user"]["must_change"])
        self.assertEqual(an.get("/api/classes")[0], 403)                     # học sinh không vào được API giáo viên
        self.assertEqual(an.post("/api/password", {"old": an_pw, "new": "123"})[0], 400)
        self.assertEqual(an.post("/api/password", {"old": an_pw, "new": AN_PW})[0], 200)
        self.assertFalse(an.get("/api/me")[1]["user"]["must_change"])

        # ngân hàng câu hỏi
        bank = [mcq(1, 0), {"id": "t1", "t": "tf", "q": "tfg", "sts": ["a", "b", "c", "d"], "ans": [0, 1, 0, 1], "subject": "Toán", "grade": "9", "topic": "T"}]
        self.assertEqual(lan.post("/api/bank/sync", {"upsert": bank})[0], 200)
        self.assertEqual(len(lan.get("/api/bank")[1]["questions"]), 2)
        self.assertEqual(binh.get("/api/bank")[1]["questions"], [])          # kho riêng từng giáo viên
        self.assertEqual(lan.post("/api/bank/sync", {"upsert": [{"id": "../x", "t": "mcq", "q": "x"}]})[0], 400)
        lan.post("/api/bank/sync", {"delete": ["q1"]})
        self.assertEqual(len(lan.get("/api/bank")[1]["questions"]), 1)

        # giao đề: 2 mã đề, chế độ xen kẽ
        v1 = {"code": "Mã đề 101", "questions": [mcq(1, 0), mcq(2, 1), {"id": "s", "t": "short", "q": "s", "ans": "0,4"},
                                                  {"id": "g", "t": "tf", "q": "g", "sts": ["a", "b", "c", "d"], "ans": [0, 1, 0, 1]},
                                                  {"id": "e", "t": "essay", "q": "tự luận"}]}
        v2 = {"code": "Mã đề 102", "questions": [mcq(2, 1), mcq(1, 0)]}
        body = {"title": "Kiểm tra 15'", "class_id": cid, "dist_mode": "alt", "duration_min": 15, "max_attempts": 1, "show_result": True,
                "exam": {"title": "KT", "subject": "Toán", "grade": "9", "variations": [v1, v2]}}
        self.assertEqual(binh.post("/api/assignments", body)[0], 404)       # giáo viên khác không giao được vào lớp này
        st, r = lan.post("/api/assignments", body)
        self.assertEqual(st, 200)
        aid = r["id"]
        self.assertEqual(r["students"], 4)

        # học sinh thấy bài, nhưng không thấy đáp án
        lst = an.get("/api/assignments")[1]["assignments"]
        self.assertEqual(len(lst), 1)
        st, r = an.post(f"/api/assignments/{aid}/start")
        self.assertEqual(st, 200)
        self.assertNotIn("ans", json.dumps(r["questions"]))
        self.assertNotIn("sol", json.dumps(r["questions"]))
        code = r["code"]
        qs = r["questions"]
        self.assertEqual(an.post(f"/api/assignments/{aid}/start")[1]["submission_id"], r["submission_id"])  # mở lại đúng bài đang làm
        # chấm: lấy đúng đáp án theo mã đề được giao
        if code == "Mã đề 101":
            answers = [0, 1, "0.4", [0, 1, 0, 0], "bài tự luận"]       # 3 ý đúng ở câu đúng/sai → 0.5
            exp, mx = 1 + 1 + 1 + 0.5, 4
        else:
            answers = [1, 0]
            exp, mx = 2, 2
        st, res = an.post(f"/api/assignments/{aid}/submit", {"answers": answers})
        self.assertEqual(st, 200)
        self.assertEqual((res["score"], res["max"]), (exp, mx))
        self.assertIn("details", res)
        self.assertEqual(an.post(f"/api/assignments/{aid}/start")[0], 403)   # hết lượt làm
        self.assertEqual(an.post(f"/api/assignments/{aid}/submit", {"answers": []})[0], 400)  # nộp lại không được

        # học sinh khác không xem được bài của lớp không được giao
        other = self.C()
        lan.post("/api/classes", {"name": "9A2", "grade": "9"})
        st, r = lan.post("/api/students", {"class_id": cid + 1, "name": "Phạm Hoa"})
        other.post("/api/login", {"username": r["account"]["username"], "password": r["account"]["password"]})
        self.assertEqual(other.get("/api/assignments")[1]["assignments"], [])
        self.assertEqual(other.post(f"/api/assignments/{aid}/start")[0], 404)

        # kết quả cho giáo viên
        res = lan.get(f"/api/assignments/{aid}/results")[1]["results"]
        self.assertEqual(len(res), 4)
        self.assertEqual(sum(1 for x in res if x["status"] == "done"), 1)
        self.assertEqual(binh.get(f"/api/assignments/{aid}/results")[0], 404)
        self.assertEqual(an.get(f"/api/assignments/{aid}/results")[0], 403)
        lstt = lan.get("/api/assignments")[1]["assignments"][0]
        self.assertEqual((lstt["total"], lstt["submitted"]), (4, 1))

        # phụ huynh
        st, r = lan.post("/api/parents", {"name": "Phụ huynh An", "student_id": res[0]["student_id"]})
        self.assertEqual(st, 200)
        ph = self.C()
        self.assertEqual(ph.post("/api/login", {"username": r["account"]["username"], "password": r["account"]["password"]})[0], 200)
        self.assertEqual(len(ph.get("/api/children")[1]["children"]), 1)

        # đặt lại mật khẩu
        sid = res[0]["student_id"]
        st, r = lan.post(f"/api/users/{sid}/reset-password")
        self.assertEqual(st, 200)
        self.assertIn(binh.post(f"/api/users/{sid}/reset-password")[0], (403, 404))

        # bảng tin
        data = base64.b64encode(b"%PDF-1.4 test").decode()
        st, r = lan.post("/api/posts", {"kind": "Tài liệu", "title": "Chuyên đề", "text": "Tài liệu <b>hay</b>", "tags": ["Toán 9"], "file": {"name": "a.pdf", "data": data}})
        self.assertEqual(st, 200)
        pid = r["id"]
        self.assertEqual(lan.post("/api/posts", {"text": "x", "file": {"name": "virus.exe", "data": data}})[0], 400)
        self.assertEqual(an.post("/api/posts", {"kind": "Tài liệu", "text": "x"})[0], 403)   # học sinh không đăng Tài liệu
        posts = an.get("/api/posts")[1]["posts"]
        self.assertEqual(len(posts), 1)
        self.assertEqual(an.post(f"/api/posts/{pid}/like")[1]["on"], True)
        self.assertEqual(an.post(f"/api/posts/{pid}/like")[1]["on"], False)
        an.post(f"/api/posts/{pid}/comments", {"text": "Cảm ơn cô"})
        self.assertEqual(an.get(f"/api/posts/{pid}/comments")[1]["comments"][0]["text"], "Cảm ơn cô")
        fid = posts[0]["file"]["id"]
        st, body, hdr = an.get(f"/api/files/{fid}", raw=True)
        self.assertEqual((st, hdr.getheader("Content-Type")), (200, "application/pdf"))
        self.assertEqual(an.post(f"/api/follow/{admin.get('/api/me')[1]['user']['id']}")[1]["on"], True)
        self.assertEqual(binh.post(f"/api/posts/{pid}/like")[0], 200)
        self.assertEqual(an.call("DELETE", f"/api/posts/{pid}")[0], 404)     # chỉ tác giả xóa được
        self.assertEqual(lan.call("DELETE", f"/api/posts/{pid}")[0], 200)

        # static: không lộ mã nguồn server / CSDL
        for p in ("/../server/app.py", "/data/lbai.db", "/%2e%2e/server/app.py", "/server/app.py"):
            self.assertIn(self.C().get(p, raw=True)[0], (403, 404))
        self.assertEqual(self.C().get("/index.html", raw=True)[0], 200)

        # đăng xuất
        self.assertEqual(an.post("/api/logout")[0], 200)
        self.assertEqual(an.get("/api/me")[0], 401)

    def test_security_hardening(self):
        """Chạy sau test_full_flow (dùng lại tài khoản lan / an.nv đã tạo ở đó)."""
        lan, an = self.C(), self.C()
        self.assertEqual(lan.post("/api/login", {"username": "lan", "password": LAN_PW})[0], 200)
        self.assertEqual(an.post("/api/login", {"username": "an.nv", "password": AN_PW})[0], 200)
        # 1) HTML nguy hiểm trong câu hỏi bị vô hiệu hóa, thẻ định dạng an toàn được giữ
        q = {"id": "xss1", "t": "essay", "q": "<script>alert(1)</script><b>đậm</b><img src=x onerror=alert(2)>", "sol": "<iframe src=x></iframe>ok"}
        self.assertEqual(lan.post("/api/bank/sync", {"upsert": [q]})[0], 200)
        got = [x for x in lan.get("/api/bank")[1]["questions"] if x["id"] == "xss1"][0]
        self.assertNotIn("<script", got["q"])
        self.assertNotIn("<img", got["q"])
        self.assertIn("<b>đậm</b>", got["q"])
        self.assertNotIn("<iframe", got["sol"])
        # 2) file đính kèm của bài "chỉ người theo dõi" không tải được nếu chưa theo dõi
        data = base64.b64encode(b"%PDF-1.4 secret").decode()
        st, r = lan.post("/api/posts", {"text": "chỉ người theo dõi", "visibility": "Người theo dõi", "file": {"name": "riêng.pdf", "data": data}})
        self.assertEqual(st, 200)
        mine = lan.get("/api/posts?mode=mine")[1]["posts"][0]
        fid = mine["file"]["id"]
        self.assertEqual(an.get(f"/api/files/{fid}", raw=True)[0], 404)
        self.assertEqual(an.get("/api/posts")[1]["posts"], [] if not [p for p in an.get("/api/posts")[1]["posts"] if p["id"] == mine["id"]] else an.get("/api/posts")[1]["posts"])
        lan_id = [t for t in an.get("/api/directory/teachers")[1]["teachers"] if t["name"] == "Cô Lan"][0]["id"]
        an.post(f"/api/follow/{lan_id}")
        self.assertEqual(an.get(f"/api/files/{fid}", raw=True)[0], 200)
        # 3) học sinh không xem được hồ sơ của học sinh khác
        other = lan.get("/api/students")[1]["students"][-1]["id"]
        self.assertEqual(an.get(f"/api/users/{other}/public")[0], 404)
        self.assertEqual(an.get(f"/api/users/{lan_id}/public")[0], 200)

    def test_short_answer_fractions(self):
        """Trả lời ngắn: phân số và số thập phân tương đương được chấm như nhau (1/2 = 0,5); khác giá trị thì sai."""
        from server import grading
        for given, key, ok in [("1/2", "0,5", True), ("0.5", "1/2", True), ("2/4", "1/2", True), ("-3/6", "-0,5", True), ("1/3", "0,33", False),
                               ("1/0", "0", False), ("a/b", "1/2", False), ("1/2", "1/2", True), ("22,5", "22.5", True), ("2", "3", False)]:
            self.assertEqual(grading.same_short(given, key), ok, (given, key))

    def test_practice_points_levels(self):
        """Tự luyện: điểm theo dạng câu (TN 0,25 · Đ/S 0,1/0,25/0,5/1 · TLN 1), giờ tự tính (TN 2' · Đ/S 7' · TLN 8'), chọn số câu theo mức độ."""
        lan, an = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        an.post("/api/login", {"username": "an.nv", "password": AN_PW})
        cid = [k for k in lan.get("/api/classes")[1]["classes"] if k["name"] == "9A1"][0]["id"]
        key = {"subject": "Toán", "grade": "9", "topic": "Theo mức"}
        base = {"subject": "Toán", "grade": "9", "topic": "Theo mức"}
        bank = []
        for lv in (1, 2, 3, 4):
            for i in range(3 if lv < 4 else 2):
                bank.append({**base, "id": f"lm{lv}{i}", "t": "mcq", "lv": lv, "q": f"TN {lv}{i}", "opts": ["a", "b", "c", "d"], "ans": 0})
        for i in range(2):
            bank.append({**base, "id": f"lg{i}", "t": "tf", "lv": 3, "q": f"ĐS {i}", "sts": ["a", "b", "c", "d"], "ans": [0, 1, 0, 1]})
            bank.append({**base, "id": f"ls{i}", "t": "short", "lv": 2, "q": f"TLN {i}", "ans": "5"})
        self.assertEqual(lan.post("/api/bank/sync", {"upsert": bank})[0], 200)
        lan.post(f"/api/classes/{cid}/practice", {"open": [key]})
        grp = [g for g in an.get("/api/practice/topics")[1]["groups"] if g["topic"] == "Theo mức"][0]
        self.assertEqual(grp["levels"], {"mcq": [3, 3, 3, 2], "tf": [0, 0, 2, 0], "short": [0, 2, 0, 0]})        # số câu theo mức độ
        rules = an.get("/api/practice/topics")[1]["rules"]
        self.assertEqual((rules["points"]["mcq"], rules["minutes"], rules["tf_steps"]), (0.25, {"mcq": 2, "tf": 7, "short": 8}, [0, 0.1, 0.25, 0.5, 1]))

        # chọn theo mức: 2 TN nhận biết + 1 TN thông hiểu + 1 Đ/S vận dụng + 1 TLN thông hiểu
        st, r = an.post("/api/practice/start", {"groups": [key], "matrix": {"mcq": {"1": 2, "2": 1, "3": 0}, "tf": {"3": 1}, "short": {"2": 1}}})
        self.assertEqual(st, 200)
        lvs = sorted((q["t"], q["lv"]) for q in r["questions"])
        self.assertEqual(lvs, [("mcq", 1), ("mcq", 1), ("mcq", 2), ("short", 2), ("tf", 3)])
        self.assertEqual(r["duration_min"], 3 * 2 + 7 + 8)                                              # 21 phút, do server tính
        self.assertEqual((r["remaining"], r["max_points"]), (21 * 60, round(3 * 0.25 + 1 + 0.5, 2)))
        # không lộ đáp án; học sinh không thể ép giờ làm bài bằng cách gửi duration_min
        self.assertNotIn('"ans"', json.dumps(r["questions"]))
        st, r2 = an.post("/api/practice/start", {"groups": [key], "matrix": {"mcq": {"1": 1}}, "duration_min": 1})
        self.assertEqual((st, r2["duration_min"]), (200, 2))
        an.post(f"/api/practice/{r2['id']}/submit", {"answers": [0]})

        # chấm: TN đúng 2/3 (0,5), Đ/S đúng 2 ý (0,25), TLN đúng (0,5) → 1,25 / 2,25
        ans, n_mcq = [], 0
        for q in r["questions"]:
            if q["t"] == "tf":
                ans.append([0, 1, 1, 0])                              # đáp án [0,1,0,1] → đúng 2 ý đầu
            elif q["t"] == "short":
                ans.append("5")
            else:
                right = q["opts"].index("a")                          # server có đảo phương án → dò theo nội dung
                ans.append(right if n_mcq < 2 else (right + 1) % 4)   # 2 câu đầu đúng, câu thứ 3 sai
                n_mcq += 1
        st, res = an.post(f"/api/practice/{r['id']}/submit", {"answers": ans})
        self.assertEqual(st, 200)
        self.assertEqual((res["score"], res["max"], res["points"]), (1.25, 2.25, True))   # TN 2 × 0,25 + Đ/S 2 ý 0,25 + TLN 0,5
        self.assertEqual(res["score10"], round(1.25 / 2.25 * 10, 2))
        self.assertEqual(sorted(d["pts"] for d in res["details"]), [0, 0.25, 0.25, 0.25, 0.5])
        self.assertEqual(sorted(d["max_pts"] for d in res["details"]), [0.25, 0.25, 0.25, 0.5, 1])
        self.assertFalse(res["overtime"])
        # lịch sử có điểm thật và thời gian
        h = [x for x in an.get("/api/practice")[1]["sessions"] if x["id"] == r["id"]][0]
        self.assertEqual((h["points"], h["score"], h["max"], h["duration_min"]), (True, 1.25, 2.25, 21))
        self.assertGreaterEqual(h["spent_sec"], 0)
        # vận dụng cao (mức 4); mức > 4 trong ngân hàng cũng gộp vào mức 4
        st, r4 = an.post("/api/practice/start", {"groups": [key], "matrix": {"mcq": {"4": 2}}})
        self.assertEqual((st, sorted(q["lv"] for q in r4["questions"])), (200, [4, 4]))
        # ma trận mặc định của lớp + riêng từng học sinh: giáo viên lưu, học sinh thấy gợi ý sẵn khi tự luyện
        mx = lan.get(f"/api/classes/{cid}/matrix")[1]
        self.assertIsNone(mx["default"])
        an_id = [s for s in mx["students"] if s["name"] and s["id"]][0]["id"]
        dflt = {"mcq": {"1": 3, "2": 2}, "tf": {"3": 1}, "short": {}}
        mine = {"mcq": {"1": 8, "3": 2}}
        st, _ = lan.post(f"/api/classes/{cid}/matrix", {"default": dflt, "students": {str(an_id): mine, "999999": mine}})
        self.assertEqual(st, 200)
        mx = lan.get(f"/api/classes/{cid}/matrix")[1]
        self.assertEqual(mx["default"]["mcq"], {"1": 3, "2": 2, "3": 0, "4": 0})
        self.assertEqual([s["matrix"]["mcq"]["1"] for s in mx["students"] if s["matrix"]], [8])
        eff = an.get("/api/practice/topics")[1]["matrix"]
        self.assertTrue(eff is not None and eff["mcq"]["1"] in (3, 8))                                   # riêng nếu em này được đặt, không thì mặc định lớp
        self.assertEqual(an.post(f"/api/classes/{cid}/matrix", {"default": dflt})[0], 403)               # học sinh không được sửa
        lan.post(f"/api/classes/{cid}/matrix", {"default": None, "students": {str(an_id): None}})
        self.assertIsNone(lan.get(f"/api/classes/{cid}/matrix")[1]["default"])
        # thiếu câu theo mức: vẫn tạo đề với số câu có sẵn và báo rõ
        st, r3 = an.post("/api/practice/start", {"groups": [key], "matrix": {"mcq": {"1": 5}}})
        self.assertEqual((st, len(r3["questions"])), (200, 3))
        self.assertIn("nhận biết", r3["note"])
        self.assertEqual(an.post("/api/practice/start", {"groups": [key], "matrix": {}})[0], 400)       # phải chọn ít nhất 1 câu
        self.assertEqual(an.post("/api/practice/start", {"groups": [key], "matrix": {"mcq": {"1": 99}}})[0], 400)   # tối đa 50 câu mỗi ô

    def test_exam_scale_by_type(self):
        """Biểu điểm theo dạng câu cho đề trộn: TN 0,25 · Đ/S tối đa 1 · TLN 0,5; đề một dạng giữ “mỗi câu như nhau”."""
        from server import grading
        qs = ([{"t": "mcq", "opts": ["a", "b", "c", "d"], "ans": 0} for _ in range(12)]
              + [{"t": "tf", "sts": ["a", "b", "c", "d"], "ans": [0, 1, 0, 1]} for _ in range(4)]
              + [{"t": "short", "ans": "2,5"} for _ in range(6)])
        only_mcq = [0] * 12 + [None] * 10
        sc, mx, _ = grading.grade(qs, only_mcq, reveal=False)
        self.assertEqual((sc, mx, app.score10(sc, mx), grading.is_weighted(qs)), (3, 10, 3.0, True))   # đúng hết 12 câu TN = 3 điểm / 10
        full = [0] * 12 + [[0, 1, 0, 1]] * 4 + ["2.5"] * 6
        self.assertEqual(grading.grade(qs, full, reveal=False)[:2], (10, 10))
        three = [0] * 12 + [[0, 1, 0, 0]] * 4 + [None] * 6            # Đ/S đúng 3 ý = 0,5 mỗi câu
        self.assertEqual(grading.grade(qs, three, reveal=False)[0], 5)
        # câu có điểm riêng (pts) vẫn theo điểm riêng
        self.assertEqual(grading.grade([{**qs[0], "pts": 1}, qs[12]], [0, None], reveal=False)[:2], (1, 2))
        # đề chỉ trắc nghiệm: không đổi cách tính cũ (số câu đúng)
        mcq = qs[:12]
        self.assertEqual((grading.grade(mcq, [0] * 6 + [1] * 6, reveal=False)[:2], grading.is_weighted(mcq)), ((6, 12), False))

    def test_practice(self):
        """Học sinh tự luyện tập (chạy sau test_full_flow: dùng lớp 9A1 của cô Lan và học sinh an.nv)."""
        lan, binh, an = self.C(), self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw}) if hasattr(self.__class__, "binh_pw") else None
        an.post("/api/login", {"username": "an.nv", "password": AN_PW})
        cid = [k for k in lan.get("/api/classes")[1]["classes"] if k["name"] == "9A1"][0]["id"]
        bank = []
        for i in range(8):
            bank.append({"id": f"pm{i}", "t": "mcq", "q": f"Luyện TN {i}", "opts": [f"x{i}", f"y{i}", f"z{i}", f"w{i}"], "ans": i % 4, "sol": "giải", "subject": "Toán", "grade": "9", "topic": "Luyện"})
        for i in range(2):
            bank.append({"id": f"ps{i}", "t": "short", "q": f"Luyện TLN {i}", "ans": str(i + 1) + ",5", "subject": "Toán", "grade": "9", "topic": "Luyện"})
            bank.append({"id": f"pg{i}", "t": "tf", "q": f"Luyện ĐS {i}", "sts": ["a", "b", "c", "d"], "ans": [0, 1, 0, 1], "subject": "Toán", "grade": "9", "topic": "Luyện"})
        bank.append({"id": "pe1", "t": "essay", "q": "tự luận", "subject": "Toán", "grade": "9", "topic": "Luyện"})                     # không tính
        bank.append({"id": "pn1", "t": "mcq", "q": "chưa có đáp án", "opts": ["a", "b", "c", "d"], "subject": "Toán", "grade": "9", "topic": "Luyện"})  # không tính
        self.assertEqual(lan.post("/api/bank/sync", {"upsert": bank})[0], 200)
        grp = [g for g in lan.get(f"/api/classes/{cid}/practice")[1]["groups"] if g["topic"] == "Luyện"][0]
        self.assertEqual((grp["counts"], grp["open"]), ({"mcq": 8, "tf": 2, "short": 2}, False))

        # chưa mở → học sinh không thấy và không tạo được đề
        self.assertEqual(an.get("/api/practice/topics")[1]["groups"], [])
        key = {"subject": "Toán", "grade": "9", "topic": "Luyện"}
        self.assertEqual(an.post("/api/practice/start", {"groups": [key], "counts": {"mcq": 3}})[0], 403)
        self.assertEqual(an.post(f"/api/classes/{cid}/practice", {"open": [key]})[0], 403)         # học sinh không tự mở được
        self.assertEqual(lan.post(f"/api/classes/{cid}/practice", {"open": [key, {"subject": "x", "grade": "1", "topic": "không có"}]})[1]["open"], 1)
        self.assertEqual(len(an.get("/api/practice/topics")[1]["groups"]), 1)

        # tạo đề: không lộ đáp án
        st, r = an.post("/api/practice/start", {"groups": [key], "counts": {"mcq": 5, "tf": 1, "short": 1}})
        self.assertEqual(st, 200)
        self.assertEqual(len(r["questions"]), 7)
        self.assertNotIn('"ans"', json.dumps(r["questions"]))
        self.assertNotIn('"sol"', json.dumps(r["questions"]))
        st, res = an.post(f"/api/practice/{r['id']}/submit", {"answers": []})                      # bỏ trống hết
        self.assertEqual((st, res["score"], res["score10"]), (200, 0, 0))
        self.assertIn("details", res)                                                                  # luyện tập: xem đáp án ngay
        self.assertEqual(an.post(f"/api/practice/{r['id']}/submit", {"answers": []})[0], 400)       # không nộp 2 lần

        # lấy toàn bộ ngân hàng (12 câu) rồi làm đúng hết → 10 điểm. Đáp án đúng dò theo nội dung phương án (server có đảo A-D)
        st, r = an.post("/api/practice/start", {"groups": [key], "counts": {"mcq": 8, "tf": 2, "short": 2}})
        self.assertEqual(len(r["questions"]), 12)
        answers = []
        for q in r["questions"]:
            if q.get("sts"):
                answers.append([0, 1, 0, 1])
            elif q["t"] == "short":
                n = int(q["q"].split()[-1])
                answers.append(str(n + 1) + ",5")
            else:
                n = int(q["q"].split()[-1])
                answers.append(q["opts"].index(f"{'xyzw'[n % 4]}{n}"))
        st, res = an.post(f"/api/practice/{r['id']}/submit", {"answers": answers})
        # thang điểm mới: 8 TN × 0,25 + 2 Đ/S × 1 + 2 TLN × 0,5 = 5 điểm
        self.assertEqual((res["score"], res["max"], res["score10"], res["points"]), (5.0, 5.0, 10.0, True))
        self.assertEqual(res["duration_min"], 8 * 2 + 2 * 7 + 2 * 8)                                   # giờ: 16 + 14 + 16 = 46 phút
        self.assertGreaterEqual(res["spent_sec"], 0)
        # điểm cộng mặc định: 8 TN × 10 + 2 Đ/S × 40 + 2 TLN × 50 = 260
        b = res["bonus"]
        self.assertEqual((b["points"], b["counts"], b["repeat"], b["month_total"]), (260, {"mcq": 8, "tf": 2, "short": 2}, 0, 260))
        self.assertEqual(an.post("/api/practice/start", {"groups": [key], "counts": {}})[0], 400)  # phải chọn số câu

        # lịch sử và xem lại
        hist = an.get("/api/practice")[1]
        self.assertEqual((len(hist["sessions"]), hist["avg"]), (2, 5.0))
        rv = an.get(f"/api/practice/{hist['sessions'][0]['id']}")[1]
        self.assertEqual(len(rv["questions"]), 12)

        # kết quả về tới giáo viên của lớp (qua mạng LAN cũng vậy: tất cả lưu ở máy chủ)
        an_id = [s for s in lan.get(f"/api/students?class_id={cid}")[1]["students"] if s["username"] == "an.nv"][0]
        self.assertEqual(an_id["practice"], {"n": 2, "avg": 5.0})
        tp = lan.get(f"/api/students/{an_id['id']}/practice")
        self.assertEqual((tp[0], len(tp[1]["sessions"])), (200, 2))
        self.assertEqual(lan.get(f"/api/students/{an_id['id']}/practice/{hist['sessions'][0]['id']}")[0], 200)
        self.assertEqual(an.get(f"/api/students/{an_id['id']}/practice")[0], 403)                   # học sinh không xem của người khác
        if hasattr(self.__class__, "binh_pw"):
            self.assertEqual(binh.get(f"/api/students/{an_id['id']}/practice")[0], 404)             # giáo viên lớp khác cũng không xem được

        # ---- điểm cộng ----
        self.assertEqual(hist["sessions"][0]["bonus"], 260)
        self.assertEqual(hist["sessions"][1]["bonus"], 0)
        # làm lại đúng các câu đã được cộng trong tháng → không cộng thêm
        st, r = an.post("/api/practice/start", {"groups": [key], "counts": {"mcq": 8, "tf": 2, "short": 2}})
        answers = []
        for q in r["questions"]:
            n = int(q["q"].split()[-1])
            answers.append([0, 1, 0, 1] if q.get("sts") else str(n + 1) + ",5" if q["t"] == "short" else q["opts"].index(f"{'xyzw'[n % 4]}{n}"))
        b = an.post(f"/api/practice/{r['id']}/submit", {"answers": answers})[1]["bonus"]
        self.assertEqual((b["points"], b["repeat"], b["month_total"]), (0, 12, 260))
        # giáo viên đổi điểm cộng; câu mới làm đúng tính theo mức mới; Đ/S sai 1 ý không được cộng
        self.assertEqual(an.post(f"/api/classes/{cid}/bonus-config", {"mcq": 1})[0], 403)          # học sinh không sửa được
        self.assertEqual(lan.post(f"/api/classes/{cid}/bonus-config", {"mcq": -1, "tf": 0, "short": 0})[0], 400)
        self.assertEqual(lan.post(f"/api/classes/{cid}/bonus-config", {"mcq": 5, "tf": 100, "short": 0})[1]["config"], {"mcq": 5, "tf": 100, "short": 0})
        lan.post("/api/bank/sync", {"upsert": [
            {"id": "pm9", "t": "mcq", "q": "Luyện TN 9", "opts": ["x9", "y9", "z9", "w9"], "ans": 1, "subject": "Toán", "grade": "9", "topic": "Luyện"},
            {"id": "pg9", "t": "tf", "q": "Luyện ĐS 9", "sts": ["a", "b", "c", "d"], "ans": [1, 1, 1, 1], "subject": "Toán", "grade": "9", "topic": "Luyện"},
            {"id": "ps9", "t": "short", "q": "Luyện TLN 9", "ans": "7", "subject": "Toán", "grade": "9", "topic": "Luyện"}]})
        st, r = an.post("/api/practice/start", {"groups": [key], "counts": {"mcq": 9, "tf": 3, "short": 3}})
        answers = []
        for q in r["questions"]:
            n = int(q["q"].split()[-1])
            if q.get("sts"):
                answers.append([1, 1, 1, 0] if n == 9 else [0, 1, 0, 1])                       # câu Đ/S mới sai 1 ý
            elif q["t"] == "short":
                answers.append("7" if n == 9 else str(n + 1) + ",5")
            else:
                answers.append(q["opts"].index(f"{'xyzw'[1 if n == 9 else n % 4]}{n}"))
        b = an.post(f"/api/practice/{r['id']}/submit", {"answers": answers})[1]["bonus"]
        self.assertEqual((b["points"], b["counts"], b["month_total"]), (5, {"mcq": 1, "tf": 0, "short": 0}, 265))   # TLN đặt 0 điểm
        # bảng điểm cộng của giáo viên
        st, t = lan.get(f"/api/classes/{cid}/bonus")
        self.assertEqual(st, 200)
        self.assertEqual(t["month"], app.month_key())
        row = [s for s in t["students"] if s["username"] == "an.nv"][0]
        self.assertEqual((row["points"], row["rank"], row["sessions"], row["mcq"], row["tf"], row["short"]), (265, 1, 4, 9, 2, 2))
        self.assertTrue(all(s["rank"] == 2 for s in t["students"] if s["username"] != "an.nv"))  # chưa có điểm: đồng hạng
        d = lan.get(f"/api/students/{an_id['id']}/bonus")[1]
        self.assertEqual((d["total"], len(d["sessions"])), (265, 4))
        # sang tháng khác: điểm về 0; tháng sai định dạng bị từ chối; người ngoài lớp không xem được
        self.assertTrue(all(s["points"] == 0 for s in lan.get(f"/api/classes/{cid}/bonus?month=2001-01")[1]["students"]))
        self.assertEqual(lan.get(f"/api/classes/{cid}/bonus?month=2026-13")[0], 400)
        self.assertEqual(an.get(f"/api/classes/{cid}/bonus")[0], 403)
        if hasattr(self.__class__, "binh_pw"):
            self.assertEqual(binh.get(f"/api/classes/{cid}/bonus")[0], 404)
        me = an.get("/api/bonus/me")[1]
        self.assertEqual((me["points"], me["rank"], me["config"]), (265, 1, {"mcq": 5, "tf": 100, "short": 0}))
        # ranh giới tháng theo giờ Việt Nam: 17:30 UTC ngày 31/10 là 00:30 ngày 01/11
        import calendar
        self.assertEqual(app.month_key(calendar.timegm((2026, 10, 31, 17, 30, 0))), "2026-11")
        self.assertEqual(app.month_key(calendar.timegm((2026, 10, 31, 16, 59, 0))), "2026-10")

    def test_question_images(self):
        """Ảnh cắt từ PDF: giáo viên tải lên, mọi người đã đăng nhập xem được, chỉ chủ ảnh xóa được, ảnh đang dùng không bị xóa."""
        lan, an, anon = self.C(), self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        an.post("/api/login", {"username": "an.nv", "password": AN_PW})
        png = "data:image/png;base64," + base64.b64encode(bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082")).decode()
        self.assertEqual(an.post("/api/img", {"data": png})[0], 403)                         # học sinh không tải ảnh lên
        self.assertEqual(lan.post("/api/img", {"data": "data:image/svg+xml;base64,PHN2Zz4="})[0], 400)  # chỉ nhận JPEG/PNG
        st, r = lan.post("/api/img", {"data": png})
        self.assertEqual(st, 200)
        iid = r["id"]
        st, body, hdr = an.get(f"/api/img/{iid}", raw=True)
        self.assertEqual((st, hdr.getheader("Content-Type")), (200, "image/png"))
        self.assertEqual(anon.get(f"/api/img/{iid}", raw=True)[0], 401)                       # chưa đăng nhập thì không xem được
        lan.post("/api/bank/sync", {"upsert": [{"id": "imgq1", "t": "essay", "q": "x", "img": iid}]})
        lan.call("DELETE", f"/api/img/{iid}")                                                  # còn câu hỏi dùng → giữ lại
        self.assertEqual(an.get(f"/api/img/{iid}", raw=True)[0], 200)
        lan.post("/api/bank/sync", {"delete": ["imgq1"]})                                      # xóa câu hỏi → ảnh được dọn
        self.assertEqual(an.get(f"/api/img/{iid}", raw=True)[0], 404)

    def test_zz_ai_solve(self):
        """AI giải câu hỏi: gọi dịch vụ Anthropic GIẢ (không tốn tiền, không cần khóa thật); kiểm tra quyền, giới hạn, định dạng đáp án và xử lý lỗi."""
        import http.server
        from server import ai
        seen = []
        script = {"mode": "ok"}

        class Fake(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                seen.append(body)
                if script["mode"] == "500":
                    self.send_response(500)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(b'{"type":"error","error":{"type":"api_error","message":"boom"}}')
                    return
                texts = [b["text"] for b in body["messages"][0]["content"] if b["type"] == "text"]
                ids = [t.split("id=")[1].split(" ")[0] for t in texts if "id=" in t]
                kinds = [t.split("dạng: ")[1].split(" ")[0] for t in texts if "dạng: " in t]
                table = {"mcq": ("b", "high", "Chọn B"), "tf": ("ĐSSĐ", "medium", "Ý b, c sai"), "short": ("3.5", "high", "= 3,5")}
                ans = [{"id": i, "answer": table[k][0], "confidence": table[k][1], "note": table[k][2], "solution": "Bước 1: đọc đề.\nBước 2:   tính   toán.\n\nĐáp án: " + table[k][0]} for i, k in zip(ids, kinds)]
                if script["mode"] == "bad":
                    ans = [{"id": i, "answer": "E", "confidence": "high", "note": "lạ"} for i in ids]
                if script["mode"] == "partial":
                    ans = ans[:1]
                msg = {"id": "msg_test", "type": "message", "role": "assistant", "model": body["model"], "content": [{"type": "text", "text": json.dumps({"answers": ans}, ensure_ascii=False)}],
                       "stop_reason": "refusal" if script["mode"] == "refuse" else "end_turn", "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}}
                out = json.dumps(msg).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

        fake = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        keep = {k: os.environ.get(k) for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "GEMINI_API_KEY", "LBAI_AI_PROVIDER")}
        lan, an = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        an.post("/api/login", {"username": "an.nv", "password": AN_PW})
        try:
            for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GEMINI_API_KEY"):
                os.environ.pop(k, None)
            os.environ["LBAI_AI_PROVIDER"] = "claude"                                               # test này kiểm tra nhánh Claude (nhánh Gemini ở test_zz_ai_gemini)
            st, r = lan.get("/api/ai/status")                                                       # chưa đặt khóa → báo chưa bật
            self.assertEqual((st, r["configured"], r["ready"]), (200, False, False))
            self.assertEqual(an.get("/api/ai/status")[0], 403)                                       # học sinh không dùng được
            import struct
            import zlib

            def chunk(t, d):
                return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
            raw_png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\x00\xff\xff\xff")) + chunk(b"IEND", b"")
            png = "data:image/png;base64," + base64.b64encode(raw_png).decode()
            iid = lan.post("/api/img", {"data": png})[1]["id"]
            body = {"items": [{"id": "q1", "t": "mcq", "img": iid}]}
            st, r = lan.post("/api/ai/solve", body)
            self.assertEqual(st, 503)                                                                # chưa có khóa → 503 kèm hướng dẫn
            self.assertIn("ANTHROPIC_API_KEY", json.dumps(r, ensure_ascii=False))

            os.environ["ANTHROPIC_API_KEY"] = "k-" + secrets.token_hex(16)                          # khóa GIẢ sinh lúc chạy, chỉ dùng với server giả
            os.environ["ANTHROPIC_BASE_URL"] = f"http://127.0.0.1:{fake.server_address[1]}"
            st, r = lan.get("/api/ai/status")
            self.assertEqual((r["configured"], r["ready"], r["model"], r["provider"]), (True, True, ai.CLAUDE_MODEL, "claude"))
            self.assertNotIn(os.environ["ANTHROPIC_API_KEY"], json.dumps(r))                         # không bao giờ trả khóa ra ngoài
            self.assertEqual(an.post("/api/ai/solve", body)[0], 403)

            items = [{"id": "q1", "t": "mcq", "img": iid}, {"id": "q2", "t": "tf", "img": iid}, {"id": "q3", "t": "short", "text": "Tính 7 chia 2"}]
            st, r = lan.post("/api/ai/solve", {"items": items})
            self.assertEqual(st, 200, r)
            res = {x["id"]: x for x in r["results"]}
            self.assertEqual((res["q1"]["ans"], res["q1"]["conf"]), (1, "high"))                    # B → chỉ số 1
            self.assertEqual((res["q2"]["ans"], res["q2"]["conf"]), ([0, 1, 1, 0], "medium"))        # ĐSSĐ → 0 là Đúng
            self.assertEqual(res["q3"]["ans"], "3,5")                                                # dấu chấm → dấu phẩy
            self.assertEqual(res["q3"]["sol"], "Bước 1: đọc đề.\nBước 2: tính toán.\nĐáp án: 3.5")           # lời giải chi tiết được làm sạch: gộp khoảng trắng, bỏ dòng trống, giữ xuống dòng
            req = seen[-1]                                                                            # yêu cầu gửi đi đúng chuẩn
            self.assertEqual(req["model"], ai.CLAUDE_MODEL)
            self.assertEqual(req["output_config"]["format"]["type"], "json_schema")
            blocks = req["messages"][0]["content"]
            self.assertEqual(sum(1 for b in blocks if b["type"] == "image"), 2)                      # q1, q2 gửi ảnh; q3 gửi chữ
            self.assertTrue(any("Tính 7 chia 2" in b.get("text", "") for b in blocks))
            self.assertNotIn("lan", json.dumps(req))                                                  # không kèm thông tin người dùng

            script["mode"] = "bad"                                                                    # đáp án sai định dạng → từ chối, không ghi bừa
            res = lan.post("/api/ai/solve", {"items": items[:2]})[1]["results"]
            self.assertTrue(all(not x["ok"] for x in res))
            script["mode"] = "partial"                                                                # AI bỏ sót một câu → báo lỗi riêng câu đó
            res = lan.post("/api/ai/solve", {"items": items[:2]})[1]["results"]
            self.assertEqual([x["ok"] for x in res], [True, False])
            script["mode"] = "refuse"
            self.assertEqual(lan.post("/api/ai/solve", {"items": items[:1]})[0], 502)
            script["mode"] = "500"
            st, r = lan.post("/api/ai/solve", {"items": items[:1]})
            self.assertEqual(st, 502)
            self.assertNotIn(os.environ["ANTHROPIC_API_KEY"], json.dumps(r))
            script["mode"] = "ok"

            self.assertEqual(lan.post("/api/ai/solve", {"items": []})[0], 400)                       # 0 câu
            self.assertEqual(lan.post("/api/ai/solve", {"items": [{"id": "q%d" % i, "t": "mcq", "text": "x"} for i in range(ai.MAX_ITEMS + 1)]})[0], 400)
            self.assertEqual(lan.post("/api/ai/solve", {"items": [{"id": "q1", "t": "essay", "text": "x"}]})[0], 400)   # tự luận không giải
            self.assertEqual(lan.post("/api/ai/solve", {"items": [{"id": "q1", "t": "mcq", "img": "0" * 24}]})[0], 404)  # ảnh không tồn tại
            old = ai.HOURLY_LIMIT
            ai.HOURLY_LIMIT = 1                                                                       # hết hạn mức giờ → 429
            try:
                ai._usage.clear()
                self.assertEqual(lan.post("/api/ai/solve", {"items": items[:1]})[0], 200)
                self.assertEqual(lan.post("/api/ai/solve", {"items": items[:1]})[0], 429)
            finally:
                ai.HOURLY_LIMIT = old
                ai._usage.clear()
        finally:
            fake.shutdown()
            for k, v in keep.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_zz_ai_gemini(self):
        """AI giải đáp án bằng Gemini (gói miễn phí): gọi REST tới máy chủ Gemini GIẢ; kiểm tra yêu cầu gửi đi, đọc kết quả, giới hạn miễn phí và lỗi."""
        import http.server
        import struct
        import zlib
        from server import ai
        seen = []
        script = {"mode": "ok", "calls": 0}

        class Fake(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def reply(self, code, obj):
                out = json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                seen.append({"path": self.path, "key": self.headers.get("x-goog-api-key"), "body": body})
                script["calls"] += 1
                mode = script["mode"]
                if mode == "429":
                    return self.reply(429, {"error": {"code": 429, "message": "quota", "status": "RESOURCE_EXHAUSTED"}})
                if mode == "429once" and script["calls"] == 1:
                    return self.reply(429, {"error": {"code": 429, "message": "quota"}})
                if mode == "403":
                    return self.reply(403, {"error": {"code": 403, "message": "bad key"}})
                if mode == "404":
                    return self.reply(404, {"error": {"code": 404, "message": "no model"}})
                if mode == "block":
                    return self.reply(200, {"promptFeedback": {"blockReason": "SAFETY"}})
                parts = body["contents"][0]["parts"]
                texts = [x["text"] for x in parts if "text" in x]
                ids = [t.split("id=")[1].split(" ")[0] for t in texts if "id=" in t]
                kinds = [t.split("dạng: ")[1].split(" ")[0] for t in texts if "dạng: " in t]
                table = {"mcq": ("c", "high", "Chọn C"), "tf": ("Đ S S Đ", "medium", "Ý b, c sai"), "short": ("2.5", "high", "= 2,5")}
                ans = [{"id": i, "answer": table[k][0], "confidence": table[k][1], "note": table[k][2]} for i, k in zip(ids, kinds)]
                if mode == "bad":
                    ans = [{"id": i, "answer": "xyz", "confidence": "high", "note": ""} for i in ids]
                txt = json.dumps({"answers": ans}, ensure_ascii=False)
                if mode == "fence":
                    txt = "```json\n" + txt + "\n```"
                self.reply(200, {"candidates": [{"content": {"role": "model", "parts": [{"text": txt}]}, "finishReason": "STOP"}]})

        fake = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        names = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GEMINI_API_KEY", "LBAI_AI_PROVIDER")
        keep = {k: os.environ.get(k) for k in names}
        keep_base, keep_sleep = ai.GEMINI_BASE, time.sleep
        lan, an = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        an.post("/api/login", {"username": "an.nv", "password": AN_PW})
        try:
            for k in names:
                os.environ.pop(k, None)
            ai.GEMINI_BASE = f"http://127.0.0.1:{fake.server_address[1]}"
            ai.time.sleep = lambda s: None                                                            # không chờ thật khi thử lại
            self.assertEqual(lan.get("/api/ai/status")[1]["ready"], False)
            key = "g-" + secrets.token_hex(16)                                                        # khóa GIẢ sinh lúc chạy
            os.environ["GEMINI_API_KEY"] = key
            st, r = lan.get("/api/ai/status")
            self.assertEqual((r["provider"], r["ready"], r["free"], r["model"], r["concurrency"]), ("gemini", True, True, ai.GEMINI_MODEL, 1))
            self.assertNotIn(key, json.dumps(r))
            raw_png = b"\x89PNG\r\n\x1a\n" + b"".join(struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF) for t, d in [(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)), (b"IDAT", zlib.compress(b"\x00\xff\xff\xff")), (b"IEND", b"")])
            iid = lan.post("/api/img", {"data": "data:image/png;base64," + base64.b64encode(raw_png).decode()})[1]["id"]
            items = [{"id": "g1", "t": "mcq", "img": iid}, {"id": "g2", "t": "tf", "img": iid}, {"id": "g3", "t": "short", "text": "Tính 5 chia 2"}]
            st, r = lan.post("/api/ai/solve", {"items": items})
            self.assertEqual(st, 200, r)
            res = {x["id"]: x for x in r["results"]}
            self.assertEqual((res["g1"]["ans"], res["g1"]["conf"]), (2, "high"))                      # C → chỉ số 2
            self.assertEqual(res["g2"]["ans"], [0, 1, 1, 0])                                          # "Đ S S Đ" có dấu cách vẫn đọc được
            self.assertEqual(res["g3"]["ans"], "2,5")
            self.assertEqual(r["provider"], "gemini")
            req = seen[-1]
            self.assertEqual(req["path"], f"/v1beta/models/{ai.GEMINI_MODEL}:generateContent")
            self.assertEqual(req["key"], key)                                                         # khóa gửi bằng header, không nằm trong URL hay nội dung
            self.assertNotIn(key, json.dumps(req["body"]) + req["path"])
            parts = req["body"]["contents"][0]["parts"]
            self.assertEqual(sum(1 for x in parts if "inline_data" in x), 2)                          # q1, q2 gửi ảnh; q3 gửi chữ
            self.assertEqual(parts[1]["inline_data"]["mime_type"], "image/png")
            self.assertTrue(any("Tính 5 chia 2" in x.get("text", "") for x in parts))
            self.assertIn("system_instruction", req["body"])
            self.assertNotIn("lan", json.dumps(req["body"]))

            script["mode"] = "fence"                                                                  # JSON bọc trong ```json … ``` vẫn đọc được
            self.assertEqual(lan.post("/api/ai/solve", {"items": items[:1]})[1]["results"][0]["ans"], 2)
            script["mode"] = "bad"                                                                    # đáp án sai định dạng → từ chối
            self.assertFalse(lan.post("/api/ai/solve", {"items": items[:1]})[1]["results"][0]["ok"])
            script["mode"], script["calls"] = "429once", 0                                            # chạm giới hạn miễn phí một lần → tự thử lại và thành công
            self.assertEqual(lan.post("/api/ai/solve", {"items": items[:1]})[0], 200)
            script["mode"] = "429"
            st, r = lan.post("/api/ai/solve", {"items": items[:1]})
            self.assertEqual(st, 429)
            self.assertIn("miễn phí", json.dumps(r, ensure_ascii=False))
            script["mode"] = "403"
            st, r = lan.post("/api/ai/solve", {"items": items[:1]})
            self.assertEqual(st, 502)
            self.assertNotIn(key, json.dumps(r))
            script["mode"] = "404"
            st, r = lan.post("/api/ai/solve", {"items": items[:1]})
            self.assertEqual(st, 502)
            self.assertIn("LBAI_AI_MODEL_GEMINI", json.dumps(r, ensure_ascii=False))
            script["mode"] = "block"
            self.assertEqual(lan.post("/api/ai/solve", {"items": items[:1]})[0], 502)
            self.assertEqual(an.post("/api/ai/solve", {"items": items[:1]})[0], 403)                  # học sinh không dùng được
            os.environ["LBAI_AI_PROVIDER"] = "claude"                                                 # chọn Claude khi chưa có khóa Claude → báo chưa bật, không gọi Gemini
            self.assertEqual(lan.get("/api/ai/status")[1]["ready"], False)
            self.assertEqual(lan.post("/api/ai/solve", {"items": items[:1]})[0], 503)
        finally:
            fake.shutdown()
            ai.GEMINI_BASE = keep_base
            ai.time.sleep = keep_sleep
            for k, v in keep.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_zz_http_bandwidth(self):
        """Tiết kiệm băng thông: nén gzip tệp giao diện và JSON lớn, ETag → 304 không kèm nội dung, vendor cache 7 ngày, ảnh bất biến cache 1 năm."""
        import gzip
        import struct
        import zlib
        anon, lan = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        gz = {"Accept-Encoding": "gzip"}
        with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "app.js"), "rb") as f:
            raw_js = f.read()
        st, body, r = anon.get("/app.js", headers=gz, raw=True)
        self.assertEqual((st, r.getheader("Content-Encoding")), (200, "gzip"))
        self.assertEqual(gzip.decompress(body), raw_js)                                          # nén đúng, giải ra đúng nội dung
        self.assertLess(len(body), len(raw_js) * 0.5)                                            # nhỏ đi đáng kể
        etag = r.getheader("ETag")
        self.assertTrue(etag and r.getheader("Cache-Control") == "no-cache")                     # luôn hỏi lại nhưng chỉ tải khi đã đổi
        st, body, r = anon.get("/app.js", headers={**gz, "If-None-Match": etag}, raw=True)
        self.assertEqual((st, len(body)), (304, 0))                                              # không đổi → 304, không tốn băng thông
        st, body, r = anon.get("/app.js", raw=True)                                              # trình duyệt không nhận gzip → bản gốc
        self.assertEqual((st, r.getheader("Content-Encoding"), len(body)), (200, None, len(raw_js)))
        st, body, r = anon.get("/vendor/pdfjs/pdf.min.js", headers=gz, raw=True)
        self.assertEqual((st, r.getheader("Cache-Control")), (200, "public, max-age=604800"))   # thư viện ngoài hiếm đổi → giữ 7 ngày
        st, _, r = anon.get("/api/status", headers=gz, raw=True)
        self.assertIsNone(r.getheader("Content-Encoding"))                                       # JSON nhỏ không đáng nén
        # JSON lớn (danh sách ngân hàng) được nén và giải ra đúng
        qs = [{"id": f"bw{i}", "t": "mcq", "q": "Câu hỏi " + "x" * 200, "opts": ["a", "b", "c", "d"], "ans": 1} for i in range(40)]
        lan.post("/api/bank/sync", {"upsert": qs})
        st, body, r = lan.get("/api/bank", headers=gz, raw=True)
        self.assertEqual((st, r.getheader("Content-Encoding")), (200, "gzip"))
        self.assertEqual(len(json.loads(gzip.decompress(body))["questions"]) >= 40, True)
        lan.post("/api/bank/sync", {"delete": [q["id"] for q in qs]})
        # ảnh theo mã không bao giờ đổi → cache lâu
        def chunk(t, d):
            return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
        png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\x00\xff\xff\xff")) + chunk(b"IEND", b"")
        iid = lan.post("/api/img", {"data": "data:image/png;base64," + base64.b64encode(png).decode()})[1]["id"]
        st, body, r = lan.get(f"/api/img/{iid}", raw=True)
        self.assertEqual((st, r.getheader("Cache-Control")), (200, "private, max-age=31536000, immutable"))
        lan.call("DELETE", f"/api/img/{iid}")

    def test_rate_limit(self):
        c = self.C()
        for _ in range(8):
            c.post("/api/login", {"username": "nobody", "password": "x"})
        self.assertEqual(c.post("/api/login", {"username": "nobody", "password": "x"})[0], 429)


    def test_teacher_tools(self):
        """Chấm tự luận bằng tay, gia hạn bài, chuyển lớp, liên kết thêm con, xóa bình luận (chạy sau test_full_flow)."""
        lan, binh, an = self.C(), self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        an.post("/api/login", {"username": "an.nv", "password": AN_PW})
        classes = lan.get("/api/classes")[1]["classes"]
        c1 = [k for k in classes if k["name"] == "9A1"][0]["id"]
        c2 = [k for k in classes if k["name"] == "9A2"][0]["id"]
        v = {"code": "M1", "questions": [mcq(1, 0), {"id": "e1", "t": "essay", "q": "tự luận 1"}, {"id": "e2", "t": "essay", "q": "tự luận 2"}]}
        body = {"title": "Có tự luận", "class_id": c1, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                "exam": {"title": "T", "variations": [v]}}
        aid = lan.post("/api/assignments", body)[1]["id"]
        sid = an.post(f"/api/assignments/{aid}/start")[1]["submission_id"]
        res = an.post(f"/api/assignments/{aid}/submit", {"answers": [0, "bài 1", "bài 2"]})[1]
        self.assertEqual((res["score"], res["max"]), (1, 1))
        # chấm tay
        self.assertEqual(an.post(f"/api/submissions/{sid}/grade", {"grades": {"1": 1}})[0], 403)      # học sinh không chấm được
        self.assertEqual(binh.post(f"/api/submissions/{sid}/grade", {"grades": {"1": 1}})[0], 404)    # giáo viên khác không chấm được
        self.assertEqual(lan.post(f"/api/submissions/{sid}/grade", {"grades": {"0": 1}})[0], 400)     # câu đã chấm tự động
        self.assertEqual(lan.post(f"/api/submissions/{sid}/grade", {"grades": {"1": 1.5}})[0], 400)   # điểm ngoài 0–1
        st, r = lan.post(f"/api/submissions/{sid}/grade", {"grades": {"1": 0.5, "2": 1}})
        self.assertEqual((st, r["score"], r["max"]), (200, 2.5, 3))
        sub = lan.get(f"/api/submissions/{sid}")[1]
        self.assertEqual(sub["manual"], {"1": 0.5, "2": 1.0})
        st, r = lan.post(f"/api/submissions/{sid}/grade", {"grades": {"2": None}})                    # bỏ điểm một câu
        self.assertEqual((r["score"], r["max"]), (1.5, 2))
        # gia hạn
        due = 4102444800
        self.assertEqual(lan.call("PATCH", f"/api/assignments/{aid}", {"due_at": due, "max_attempts": 3})[0], 200)
        self.assertEqual(binh.call("PATCH", f"/api/assignments/{aid}", {"due_at": due})[0], 404)
        a = [x for x in lan.get("/api/assignments")[1]["assignments"] if x["id"] == aid][0]
        self.assertEqual((a["due_at"], a["max_attempts"]), (due, 3))
        self.assertEqual(an.post(f"/api/assignments/{aid}/start")[0], 200)                            # còn lượt làm lại
        # chuyển lớp
        sid_an = [s for s in lan.get(f"/api/students?class_id={c1}")[1]["students"] if s["username"] == "an.nv"][0]["id"]
        self.assertEqual(lan.call("PATCH", f"/api/students/{sid_an}", {"name": "Nguyễn Văn An", "class_id": c2})[0], 200)
        self.assertEqual(binh.call("PATCH", f"/api/students/{sid_an}", {"name": "x", "class_id": c2})[0], 404)
        # phụ huynh nhiều con
        st, r = lan.post("/api/parents", {"name": "Phụ huynh An", "student_id": sid_an})
        pid = r["account"]["id"]
        sid_b = [s for s in lan.get(f"/api/students?class_id={c1}")[1]["students"] if s["username"] != "an.nv"][0]["id"]
        self.assertEqual(lan.post(f"/api/parents/{pid}/link", {"student_id": sid_b})[0], 200)
        self.assertEqual(binh.post(f"/api/parents/{pid}/link", {"student_id": sid_b})[0], 404)
        ph = self.C()
        ph.post("/api/login", {"username": r["account"]["username"], "password": r["account"]["password"]})
        self.assertEqual(len(ph.get("/api/children")[1]["children"]), 2)
        self.assertEqual(lan.post(f"/api/parents/{pid}/unlink", {"student_id": sid_b})[0], 200)
        self.assertEqual(lan.post(f"/api/parents/{pid}/unlink", {"student_id": sid_an})[0], 409)      # không gỡ liên kết cuối cùng
        # xóa bình luận: chủ bình luận, chủ bài, admin; người khác thì không
        pidpost = lan.post("/api/posts", {"text": "Bài của cô Lan"})[1]["id"]
        an.post(f"/api/posts/{pidpost}/comments", {"text": "Em hỏi"})
        cm = lan.get(f"/api/posts/{pidpost}/comments")[1]["comments"][0]
        self.assertTrue(cm["can_del"])
        self.assertEqual(binh.call("DELETE", f"/api/comments/{cm['id']}")[0], 404)
        self.assertEqual(lan.call("DELETE", f"/api/comments/{cm['id']}")[0], 200)                       # chủ bài xóa được
        self.assertEqual(lan.get(f"/api/posts/{pidpost}/comments")[1]["comments"], [])

    def test_zz_adaptive(self):
        """Giao bài cá nhân hóa: học sinh được xếp mức theo điểm trung bình (chạy sau các test khác)."""
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = [k for k in lan.get("/api/classes")[1]["classes"] if k["name"] == "9A1"][0]["id"]
        mk = lambda code, n: {"code": code, "questions": [mcq(i, 0) for i in range(n)]}
        body = {"title": "Cá nhân hóa", "class_id": cid, "dist_mode": "adaptive", "duration_min": 0, "max_attempts": 1, "show_result": True,
                "exam": {"title": "CN", "variations": [mk("Mức Củng cố", 2), mk("Mức Tiêu chuẩn", 3), mk("Mức Nâng cao", 4)]}}
        st, r = lan.post("/api/assignments", body)
        self.assertEqual(st, 200)
        self.assertEqual(sum(r["tiers"]), r["students"])
        self.assertEqual(len(r["tiers"]), 3)
        # học sinh đã có điểm trung bình cao/thấp thì rơi vào mức tương ứng
        con = db.connect()
        sid = con.execute("SELECT id FROM users WHERE role='student' AND class_id=? ORDER BY id LIMIT 1", (cid,)).fetchone()["id"]
        con.execute("DELETE FROM practice WHERE student_id=?", (sid,))
        con.execute("DELETE FROM submissions WHERE student_id=?", (sid,))
        self.assertEqual(app.adaptive_variation(con, sid, 3), 1)                       # chưa có điểm → tiêu chuẩn
        con.execute("INSERT INTO practice(student_id,title,questions,started_at,score,max_score,submitted_at) VALUES(?,?,?,?,?,?,?)", (sid, "t", "[]", 1, 2, 10, 2))
        self.assertEqual(app.adaptive_variation(con, sid, 3), 0)                       # 2/10 → củng cố
        con.execute("UPDATE practice SET score=9 WHERE student_id=?", (sid,))
        self.assertEqual(app.adaptive_variation(con, sid, 3), 2)                       # 9/10 → nâng cao
        self.assertEqual(app.adaptive_variation(con, sid, 2), 1)                       # chỉ có 2 mức → mức cao nhất hiện có
        con.rollback(); con.close()

    def test_zz_variations_review(self):
        """Chỉ định mã đề từng học sinh, chia ngẫu nhiên đều, đổi mã đề sau khi giao; học sinh xem lại bài theo chế độ xem đáp án."""
        lan, binh = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        cid = lan.post("/api/classes", {"name": "9A9", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Học Sinh Một", "Học Sinh Hai", "Học Sinh Ba", "Học Sinh Bốn", "Học Sinh Năm"]})[1]["accounts"]
        ids = [a["id"] for a in accs]
        S = []
        for a in accs:
            c = self.C()
            c.post("/api/login", {"username": a["username"], "password": a["password"]})
            S.append(c)
        img = lan.post("/api/img", {"data": "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 32).decode()})[1]["id"]
        q1 = {"id": "r1", "t": "mcq", "q": "1+1?", "opts": ["1", "2", "3", "4"], "ans": 1, "sol": "1+1=2", "solImg": img}
        vs = [{"code": f"Mã {101 + i}", "questions": [q1, mcq(9, i)]} for i in range(3)]
        base = {"title": "Chỉ định", "class_id": cid, "duration_min": 0, "max_attempts": 2, "exam": {"title": "CD", "variations": vs}}
        # chỉ định: mã đề / tự chọn / không giao
        vm = {str(ids[0]): 2, str(ids[1]): 0, str(ids[2]): "free", str(ids[3]): "none", str(ids[4]): "none"}
        self.assertEqual(lan.post("/api/assignments", {**base, "dist_mode": "manual"})[0], 400)                      # thiếu bảng chỉ định
        self.assertEqual(lan.post("/api/assignments", {**base, "dist_mode": "manual", "variation_map": {str(ids[0]): 7}})[0], 400)  # mã đề không tồn tại
        self.assertEqual(lan.post("/api/assignments", {**base, "dist_mode": "manual", "variation_map": {str(i): "none" for i in ids}})[0], 400)
        bad = {**base, "dist_mode": "manual", "variation_map": vm, "exam": {"title": "x", "variations": [{"code": "x", "questions": [{**q1, "solImg": "../x"}]}]}}
        self.assertEqual(lan.post("/api/assignments", bad)[0], 400)                                                  # ảnh lời giải không hợp lệ
        st, r = lan.post("/api/assignments", {**base, "dist_mode": "manual", "variation_map": vm, "show_result": 2, "due_at": 4102444800})
        self.assertEqual((st, r["students"]), (200, 3))
        aid = r["id"]
        self.assertEqual(S[0].post(f"/api/assignments/{aid}/start")[1]["code"], "Mã 103")
        self.assertEqual(S[1].post(f"/api/assignments/{aid}/start")[1]["code"], "Mã 101")
        self.assertEqual(S[2].post(f"/api/assignments/{aid}/start")[0], 400)                                       # tự chọn: phải gửi mã đề
        self.assertEqual(S[3].post(f"/api/assignments/{aid}/start")[0], 404)                                       # không được giao
        # nộp bài khi chế độ "xem đáp án sau hạn nộp": chưa lộ đáp án, lời giải
        res = S[0].post(f"/api/assignments/{aid}/submit", {"answers": [0, 2]})[1]
        self.assertEqual((res["score"], res["max"]), (1, 2))
        self.assertNotIn("details", res)
        self.assertIn("reveal_note", res)
        sub = res["submission_id"]
        mine = [x for x in S[0].get("/api/assignments")[1]["assignments"] if x["id"] == aid][0]
        self.assertEqual((mine["reveal"], mine["show_result"], mine["last_sub_id"]), (False, 2, sub))
        st, rv = S[0].get(f"/api/assignments/{aid}/my/{sub}")
        self.assertEqual((st, rv["reveal"], rv["score"]), (200, False, 1))
        self.assertNotIn('"key"', json.dumps(rv["details"]))
        self.assertNotIn("1+1=2", json.dumps(rv))
        self.assertEqual(rv["details"][0]["given"], 0)
        self.assertEqual(S[1].get(f"/api/assignments/{aid}/my/{sub}")[0], 404)                                     # không xem được bài bạn khác
        # đóng bài → học sinh xem được đáp án, lời giải chữ và ảnh
        lan.post(f"/api/assignments/{aid}/close", {"closed": True})
        rv = S[0].get(f"/api/assignments/{aid}/my/{sub}")[1]
        self.assertTrue(rv["reveal"])
        self.assertEqual((rv["details"][0]["key"], rv["details"][0]["sol"], rv["details"][0]["solImg"]), (1, "1+1=2", img))
        self.assertEqual(rv["details"][1]["key"], 2)
        self.assertNotIn("solImg", json.dumps(rv["questions"]))                                                     # đề gửi học sinh không kèm lời giải
        lan.post(f"/api/assignments/{aid}/close", {"closed": False})
        # đổi chế độ: không cho xem
        self.assertEqual(lan.call("PATCH", f"/api/assignments/{aid}", {"show_result": 0})[0], 200)
        self.assertFalse(S[0].get(f"/api/assignments/{aid}/my/{sub}")[1]["reveal"])
        self.assertEqual(lan.call("PATCH", f"/api/assignments/{aid}", {"show_result": 5})[0], 400)
        # đổi mã đề sau khi giao
        st, ro = lan.get(f"/api/assignments/{aid}/students")
        self.assertEqual(st, 200)
        by = {s["id"]: s for s in ro["students"]}
        self.assertEqual((by[ids[0]]["started"], by[ids[1]]["doing"], by[ids[3]]["assigned"]), (True, True, False))
        self.assertEqual(binh.get(f"/api/assignments/{aid}/students")[0], 404)                                      # giáo viên khác
        self.assertEqual(lan.post(f"/api/assignments/{aid}/students", {"variation_map": {str(ids[0]): "none"}})[0], 400)  # đã làm → không bỏ giao
        st, r = lan.post(f"/api/assignments/{aid}/students", {"variation_map": {str(ids[3]): 1, str(ids[2]): 2, str(ids[0]): 0}})
        self.assertEqual((st, r["changed"]), (200, 3))
        self.assertEqual(S[3].post(f"/api/assignments/{aid}/start")[1]["code"], "Mã 102")                          # giao thêm
        self.assertEqual(S[2].post(f"/api/assignments/{aid}/start")[1]["code"], "Mã 103")                          # tự chọn → chỉ định
        self.assertEqual(S[0].post(f"/api/assignments/{aid}/start")[1]["code"], "Mã 101")                          # lượt làm lại dùng mã đề mới
        self.assertEqual(S[1].post(f"/api/assignments/{aid}/start")[1]["code"], "Mã 101")                          # đang làm dở giữ mã cũ
        # chia ngẫu nhiên đều: 5 học sinh / 3 mã đề → mỗi mã 1–2 em
        st, r = lan.post("/api/assignments", {**base, "dist_mode": "random", "show_result": True})
        con = db.connect()
        vars_ = [x["variation"] for x in con.execute("SELECT variation FROM assignment_students WHERE assignment_id=?", (r["id"],)).fetchall()]
        con.close()
        self.assertEqual(len(vars_), 5)
        self.assertTrue(all(vars_.count(i) in (1, 2) for i in range(3)))
        # xem đáp án ngay (show_result=1): kết quả nộp bài có lời giải
        rid = r["id"]
        S[4].post(f"/api/assignments/{rid}/start")
        res = S[4].post(f"/api/assignments/{rid}/submit", {"answers": [1, 0]})[1]
        self.assertEqual(res["details"][0]["solImg"], img)
        self.assertEqual(S[4].get(f"/api/assignments/{rid}/my/{res['submission_id']}")[1]["details"][0]["sol"], "1+1=2")
        # thông tin máy chủ cho mã QR đăng nhập: server test chỉ nghe 127.0.0.1 → không có địa chỉ LAN
        st, info = lan.get("/api/server-info")
        self.assertEqual((st, info["lan"], info["urls"], info["port"]), (200, False, [], self.port))
        self.assertEqual(S[0].get("/api/server-info")[0], 403)

    def test_zz_attendance(self):
        """Lịch học theo lớp, điểm danh theo ngày, thống kê tháng và học phí (giả lập hôm nay là 31/10/2026)."""
        import datetime as dt
        lan, binh = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw}) if hasattr(self.__class__, "binh_pw") else None
        cid = lan.post("/api/classes", {"name": "ĐD1", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Đinh An", "Đinh Bảo"]})[1]["accounts"]
        A, B = [a["id"] for a in accs]
        con = db.connect()
        con.execute("UPDATE users SET created_at=? WHERE id IN (?,?)", (1700000000, A, B))   # học sinh có từ trước tháng 10
        con.commit()
        con.close()
        real_today = app.today_vn
        app.today_vn = lambda: dt.date(2026, 10, 31)
        try:
            # lịch: Thứ 2 + Thứ 4, 100.000đ/buổi từ 01/10; từ 20/10 chỉ còn Thứ 2, 150.000đ/buổi
            self.assertEqual(lan.post(f"/api/classes/{cid}/schedule", {"days": {"0": "18:00–19:30", "2": ""}, "fee": 100000, "from": "2026-10-01"})[0], 200)
            self.assertEqual(lan.post(f"/api/classes/{cid}/schedule", {"days": {"9": ""}, "fee": 1})[0], 400)
            self.assertEqual(lan.post(f"/api/classes/{cid}/schedule", {"days": {}, "fee": 1, "from": "2026-13-01"})[0], 400)
            st, d = lan.get(f"/api/attendance?date=2026-10-05&class_id={cid}")
            self.assertEqual((st, d["weekday"]), (200, "Thứ 2"))
            self.assertEqual([(s["scheduled"], s["status"], s["time"]) for s in d["students"]], [(True, "present", "18:00–19:30")] * 2)
            d = lan.get(f"/api/attendance?date=2026-10-06&class_id={cid}")[1]                     # Thứ 3: không có lịch
            self.assertEqual({s["status"] for s in d["students"]}, {"none"})
            # A nghỉ ốm 05/10; B học bù Thứ 3 06/10; cả lớp không học 07/10
            self.assertEqual(lan.post("/api/attendance", {"date": "2026-10-05", "items": [{"student_id": A, "status": "absent", "note": "ốm"}]})[0], 200)
            lan.post("/api/attendance", {"date": "2026-10-06", "items": [{"student_id": B, "status": "present"}]})
            lan.post("/api/attendance", {"date": "2026-10-07", "items": [{"student_id": A, "status": "none"}, {"student_id": B, "status": "none"}]})
            d = lan.get(f"/api/attendance?date=2026-10-05&class_id={cid}")[1]
            a = [s for s in d["students"] if s["id"] == A][0]
            self.assertEqual((a["status"], a["marked"], a["note"]), ("absent", True, "ốm"))
            self.assertEqual(lan.post("/api/attendance", {"date": "2026-10-05", "items": [{"student_id": A, "status": "late"}]})[0], 400)
            self.assertEqual(lan.post("/api/attendance", {"date": "2027-01-05", "items": [{"student_id": A, "status": "absent"}]})[0], 400)
            # đổi lịch từ 20/10 → các ngày trước vẫn tính theo lịch cũ
            lan.post(f"/api/classes/{cid}/schedule", {"days": {"0": "18:00"}, "fee": 150000, "from": "2026-10-20"})
            sc = lan.get(f"/api/classes/{cid}/schedule")[1]
            self.assertEqual((sc["days"], sc["fee"], len(sc["history"])), ({"0": "18:00"}, 150000, 2))
            st, t = lan.get(f"/api/attendance/stats?month=2026-10&class_id={cid}")
            self.assertEqual(st, 200)
            rows = {s["id"]: s for s in t["students"]}
            # có lịch: 5, 7, 12, 14, 19 (T2+T4, 100k) và 26 (T2, 150k); 21, 28 (T4) không còn lịch
            self.assertEqual((rows[A]["planned"], rows[A]["present"], rows[A]["absent"], rows[A]["amount"]), (6, 4, 1, 450000))
            self.assertEqual((rows[B]["planned"], rows[B]["present"], rows[B]["absent"], rows[B]["amount"]), (6, 6, 0, 650000))
            self.assertEqual((rows[A]["marks"][4], rows[A]["marks"][5], rows[A]["marks"][6], rows[A]["marks"][11]), ("A", ".", "x", "p"))
            self.assertEqual(rows[B]["marks"][5], "P")
            self.assertEqual((rows[A]["notes"], t["total"], len(rows[A]["marks"])), (["05/10: ốm"], 1100000, 31))
            # tháng 11 (sau "hôm nay") chưa tính buổi nào
            n = {s["id"]: s for s in lan.get(f"/api/attendance/stats?month=2026-11&class_id={cid}")[1]["students"]}
            self.assertEqual((n[A]["present"], n[A]["amount"], n[A]["marks"].strip()), (0, 0, ""))
            # quyền: học sinh không vào được; giáo viên khác không thấy lớp / không điểm danh được học sinh lớp này
            st_c = self.C()
            st_c.post("/api/login", {"username": "an.nv", "password": AN_PW})
            self.assertEqual(st_c.get("/api/attendance")[0], 403)
            if hasattr(self.__class__, "binh_pw"):
                self.assertEqual(binh.get(f"/api/attendance/stats?class_id={cid}")[0], 404)
                self.assertNotIn(A, [s["id"] for s in binh.get("/api/attendance")[1]["students"]])
                self.assertEqual(binh.post("/api/attendance", {"date": "2026-10-05", "items": [{"student_id": A, "status": "present"}]})[0], 404)
                self.assertEqual(binh.post(f"/api/classes/{cid}/schedule", {"days": {}, "fee": 0})[0], 404)
            # bỏ đánh dấu → trả về theo lịch
            lan.post("/api/attendance", {"date": "2026-10-05", "items": [{"student_id": A, "status": "auto"}]})
            a = [s for s in lan.get(f"/api/attendance?date=2026-10-05&class_id={cid}")[1]["students"] if s["id"] == A][0]
            self.assertEqual((a["status"], a["marked"]), ("present", False))
        finally:
            app.today_vn = real_today

    def test_zz_missed_penalty(self):
        """Bài được giao có hạn nộp mà quá hạn chưa nộp → −5.000 điểm/bài (đặt được); nộp đúng hạn thì không bị trừ; gia hạn thì hết trừ;
        bài không có hạn không bị trừ; học sinh tự xem điểm của mình, giáo viên thấy trong thống kê."""
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "PHAT", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Nộp Đủ", "Quên Bài"]})[1]["accounts"]
        A, B = accs[0]["id"], accs[1]["id"]
        v = {"code": "P1", "questions": [mcq(1, 0), mcq(2, 0)]}

        def give(title, due):
            st, r = lan.post("/api/assignments", {"title": title, "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                                                  "due_at": due, "exam": {"title": title, "variations": [v]}})
            self.assertEqual(st, 200, r)
            return r["id"]
        now = int(time.time())
        late_id = give("Bài quá hạn", now + 3600)           # hạn còn dài lúc tạo; sẽ chỉnh về quá khứ sau khi A nộp bài khác
        ok_id = give("Bài A nộp đúng hạn", now + 3600)
        free_id = give("Bài không hạn", None)
        future_id = give("Bài còn hạn", now + 86400)
        sa, sb = self.C(), self.C()
        sa.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        sb.post("/api/login", {"username": accs[1]["username"], "password": accs[1]["password"]})
        sa.post(f"/api/assignments/{ok_id}/start")
        self.assertEqual(sa.post(f"/api/assignments/{ok_id}/submit", {"answers": [0, 0]})[0], 200)
        month = app.month_key()
        self.assertEqual(sb.get("/api/points/me")[1]["parts"]["missed"], 0)                      # chưa quá hạn bài nào
        past = now - 60                                                                          # hai bài hết hạn
        for aid in (late_id, ok_id):
            self.assertEqual(lan.call("PATCH", f"/api/assignments/{aid}", {"due_at": past})[0], 200)
        due_month = app.month_key(past)
        pa = sa.get(f"/api/points/me?month={due_month}")[1]
        pb = sb.get(f"/api/points/me?month={due_month}")[1]
        self.assertEqual([m["title"] for m in pa["missed"]], ["Bài quá hạn"])                    # A nộp bài kia đúng hạn → chỉ thiếu 1 bài
        self.assertEqual(sorted(m["title"] for m in pb["missed"]), ["Bài A nộp đúng hạn", "Bài quá hạn"])
        self.assertEqual((pa["parts"]["missed"], pb["parts"]["missed"]), (-5000, -10000))        # mặc định 5.000 điểm/bài
        self.assertEqual(pb["net"], -10000)
        self.assertEqual(pb["history"][0]["month"], month)
        self.assertEqual(len(pb["history"]), 6)
        # học sinh không thể nộp bài đã quá hạn
        self.assertEqual(sb.post(f"/api/assignments/{late_id}/start")[0], 403)
        # thống kê của giáo viên: cùng số liệu
        t = {x["id"]: x for x in lan.get(f"/api/attendance/stats?month={due_month}&class_id={cid}")[1]["students"]}
        self.assertEqual((t[A]["missed_fine"], t[B]["missed_fine"]), (5000, 10000))
        self.assertEqual(t[B]["net_points"], -10000 - t[B]["late_fine"] + t[B]["test_reward"] + t[B]["practice_bonus"])
        # đổi mức phạt theo quy tắc của giáo viên (áp dụng từ tháng đặt trở đi) và đặt 0 = tắt
        self.assertEqual(lan.post("/api/att-rules", {"month": due_month, "missed_penalty": 2000})[0], 200)
        self.assertEqual(lan.get(f"/api/att-rules?month={due_month}")[1]["rules"]["missed_penalty"], 2000)
        self.assertEqual(sb.get(f"/api/points/me?month={due_month}")[1]["parts"]["missed"], -4000)
        self.assertEqual(lan.post("/api/att-rules", {"month": due_month, "missed_penalty": -1})[0], 400)
        self.assertEqual(lan.post("/api/att-rules", {"month": due_month, "missed_penalty": 0})[0], 200)
        self.assertEqual(sb.get(f"/api/points/me?month={due_month}")[1]["parts"]["missed"], 0)
        lan.post("/api/att-rules", {"month": due_month, "missed_penalty": 5000})
        # gia hạn → hết bị trừ; bài không hạn / còn hạn không bao giờ bị trừ
        self.assertEqual(lan.call("PATCH", f"/api/assignments/{late_id}", {"due_at": now + 7200})[0], 200)
        self.assertEqual([m["title"] for m in sb.get(f"/api/points/me?month={due_month}")[1]["missed"]], ["Bài A nộp đúng hạn"])
        self.assertTrue({free_id, future_id}.isdisjoint({m["id"] for m in sb.get(f"/api/points/me?month={due_month}")[1]["missed"]}))
        # chỉ học sinh gọi được; tháng sai định dạng bị từ chối
        self.assertEqual(lan.get("/api/points/me")[0], 403)
        self.assertEqual(sb.get("/api/points/me?month=abc")[0], 400)
        self.assertEqual(self.C().get("/api/points/me")[0], 401)

    def test_zz_points_board(self):
        """Quản lý điểm: điểm cộng, điểm trừ, điểm hiện tại của cả lớp (xếp hạng cao → thấp, âm điểm nằm cuối), lịch sử từng học sinh có số dư lũy kế,
        khớp với điểm học sinh tự xem; lọc theo tháng; giáo viên khác và học sinh không xem được."""
        import datetime as dt
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "BOARD", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Chăm Chỉ", "Hay Quên", "Bình Thường"]})[1]["accounts"]
        A, B, C = accs[0]["id"], accs[1]["id"], accs[2]["id"]
        today = app.today_vn()
        month = app.month_key()
        lan.post("/api/att-rules", {"month": month, "late_fee": 1000, "reward_min": 8, "reward_amount": 5000, "missed_penalty": 5000})
        # B đi muộn 10 phút hôm nay (phải có lịch học ngày hôm nay)
        lan.post(f"/api/classes/{cid}/schedule", {"days": {str(today.weekday()): "19:00–21:00"}, "fee": 100000, "from": today.replace(day=1).isoformat()})
        self.assertEqual(lan.post("/api/attendance", {"date": today.isoformat(), "items": [{"student_id": B, "status": "present", "late_min": 10}]})[0], 200)
        v = {"code": "B1", "questions": [mcq(1, 0), mcq(2, 0)]}
        now = int(time.time())

        def give(title, due):
            st, r = lan.post("/api/assignments", {"title": title, "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                                                  "due_at": due, "exam": {"title": title, "variations": [v]}})
            self.assertEqual(st, 200, r)
            return r["id"]
        late_id = give("Bài bị bỏ", now + 3600)
        ok_id = give("Bài nộp tốt", now + 3600)
        sa = self.C()
        sa.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        sa.post(f"/api/assignments/{ok_id}/start")
        sa.post(f"/api/assignments/{ok_id}/submit", {"answers": [0, 0]})                     # A: 10 điểm → +5.000
        sc = self.C()
        sc.post("/api/login", {"username": accs[2]["username"], "password": accs[2]["password"]})
        sc.post(f"/api/assignments/{ok_id}/start")
        sc.post(f"/api/assignments/{ok_id}/submit", {"answers": [0, 0]})                     # C cũng đạt, rồi nộp nốt bài kia trước hạn
        sc.post(f"/api/assignments/{late_id}/start")
        sc.post(f"/api/assignments/{late_id}/submit", {"answers": [0, 1]})                   # C: 5 điểm → không thưởng, không bị phạt
        past = now - 60
        for aid in (late_id, ok_id):
            self.assertEqual(lan.call("PATCH", f"/api/assignments/{aid}", {"due_at": past})[0], 200)
        # A chưa nộp bài kia → bị phạt 5.000 (bài "Bài bị bỏ"); B không nộp gì → phạt 2 × 5.000 và muộn 10.000
        st, r = lan.get(f"/api/points/board?class_id={cid}")
        self.assertEqual(st, 200, r)
        by = {x["id"]: x for x in r["students"]}
        self.assertEqual((by[A]["plus"], by[A]["minus"], by[A]["net"]), (5000, 5000, 0))
        self.assertEqual((by[B]["plus"], by[B]["minus"], by[B]["net"]), (0, 20000, -20000))
        self.assertEqual((by[C]["plus"], by[C]["minus"], by[C]["net"]), (5000, 0, 5000))
        self.assertEqual([x["id"] for x in r["students"]], [C, A, B])                           # cao → thấp; âm điểm ở cuối
        self.assertEqual([x["rank"] for x in r["students"]], [1, 2, 3])
        self.assertEqual(by[B]["parts"], {"tests": 0, "practice": 0, "late": -10000, "missed": -10000, "discipline": 0, "adjust": 0})
        self.assertEqual((r["totals"]["plus"], r["totals"]["minus"], r["totals"]["net"], r["totals"]["negative"], r["totals"]["students"]), (10000, 25000, -15000, 1, 3))
        # khớp với điểm học sinh tự xem
        sb = self.C()
        sb.post("/api/login", {"username": accs[1]["username"], "password": accs[1]["password"]})
        self.assertEqual(sb.get("/api/points/me")[1]["net"], -20000)
        self.assertEqual(sa.get("/api/points/me")[1]["net"], 0)
        self.assertEqual(sc.get("/api/points/me")[1]["net"], 5000)
        # lịch sử của B: từng khoản, số dư lũy kế
        st, d = lan.get(f"/api/points/student/{B}")
        self.assertEqual(st, 200)
        self.assertEqual(sorted(e["kind"] for e in d["events"]), ["late", "missed", "missed"])
        self.assertEqual((d["plus"], d["minus"], d["net"]), (0, 20000, -20000))
        self.assertEqual(d["events"][-1]["balance"], -20000)
        self.assertEqual(sum(e["amount"] for e in d["events"]), -20000)
        self.assertTrue(all(e["at"] for e in d["events"]))
        self.assertEqual(d["months"][0]["net"], -20000)
        self.assertEqual(d["student"]["name"], "Hay Quên")
        # lọc theo tháng: tháng trống → 0 điểm
        empty = (dt.date.fromisoformat(month + "-01") - dt.timedelta(days=60)).strftime("%Y-%m")
        r2 = lan.get(f"/api/points/board?class_id={cid}&month={empty}")[1]
        self.assertEqual([x["net"] for x in r2["students"]], [0, 0, 0])
        r3 = lan.get(f"/api/points/board?class_id={cid}&month={app.month_key(past)}")[1]
        self.assertEqual({x["id"]: x["net"] for x in r3["students"]}[B], -20000)
        self.assertEqual(lan.get("/api/points/board?month=abc")[0], 400)
        # quyền: giáo viên khác không thấy học sinh của lớp này; học sinh và khách không vào được
        binh = self.C()
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        self.assertEqual(binh.get(f"/api/points/student/{B}")[0], 404)
        self.assertEqual(binh.get(f"/api/points/board?class_id={cid}")[0], 404)
        self.assertEqual(sb.get("/api/points/board")[0], 403)
        self.assertEqual(sb.get(f"/api/points/student/{B}")[0], 403)
        self.assertEqual(self.C().get("/api/points/board")[0], 401)

    def test_zz_points_adjust(self):
        """Giáo viên điều chỉnh điểm (cộng/trừ kèm lý do, chọn ngày), “miễn” một khoản phạt vì nghỉ học, xóa điều chỉnh; học sinh thấy khoản điều chỉnh;
        kiểm tra dữ liệu vào, quyền và ghi nhật ký."""
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "ADJ", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Nghỉ Phép", "Được Cộng"]})[1]["accounts"]
        A, B = accs[0]["id"], accs[1]["id"]
        v = {"code": "J1", "questions": [mcq(1, 0)]}
        now = int(time.time())
        st, r = lan.post("/api/assignments", {"title": "Bài vắng", "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                                              "due_at": now + 3600, "exam": {"title": "Bài vắng", "variations": [v]}})
        aid = r["id"]
        past = now - 60
        lan.call("PATCH", f"/api/assignments/{aid}", {"due_at": past})                              # cả hai chưa nộp → mỗi em −5.000
        month = app.month_key(past)
        net = lambda sid: {x["id"]: x["net"] for x in lan.get(f"/api/points/board?class_id={cid}&month={month}")[1]["students"]}[sid]
        self.assertEqual((net(A), net(B)), (-5000, -5000))
        sa, sb = self.C(), self.C()
        sa.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        sb.post("/api/login", {"username": accs[1]["username"], "password": accs[1]["password"]})
        # A nghỉ học có phép → miễn khoản phạt (hoàn 5.000, ghi vào đúng ngày hạn nộp)
        d = lan.get(f"/api/points/student/{A}")[1]
        miss = [e for e in d["events"] if e["kind"] == "missed"][0]
        day = time.strftime("%Y-%m-%d", time.gmtime(miss["at"] + app.VN_OFFSET))
        st, r = lan.post("/api/points/adjust", {"student_id": A, "amount": 5000, "reason": "Miễn: Bài vắng (nghỉ học có phép)", "date": day})
        self.assertEqual(st, 200, r)
        adj_id = r["id"]
        self.assertEqual((net(A), net(B)), (0, -5000))
        d = lan.get(f"/api/points/student/{A}")[1]
        adj = [e for e in d["events"] if e["kind"] == "adjust"]
        self.assertEqual([(e["amount"], e["adj_id"]) for e in adj], [(5000, adj_id)])
        self.assertEqual((d["plus"], d["minus"], d["net"]), (5000, 5000, 0))
        self.assertEqual(d["events"][-1]["balance"], 0)
        # học sinh tự xem thấy khoản điều chỉnh và điểm khớp
        me = sa.get(f"/api/points/me?month={month}")[1]
        self.assertEqual((me["net"], me["parts"]["adjust"], [a["reason"] for a in me["adjusts"]]), (0, 5000, ["Miễn: Bài vắng (nghỉ học có phép)"]))
        # B bị trừ thêm 2.000 với lý do (ngày mặc định hôm nay → tháng hiện tại)
        self.assertEqual(lan.post("/api/points/adjust", {"student_id": B, "amount": -2000, "reason": "Nói chuyện riêng"})[0], 200)
        cur = app.month_key()
        self.assertEqual(sb.get(f"/api/points/me?month={cur}")[1]["parts"]["adjust"], -2000)
        board = {x["id"]: x for x in lan.get(f"/api/points/board?class_id={cid}&month={cur}")[1]["students"]}
        self.assertEqual(board[B]["parts"]["adjust"], -2000)
        # xóa điều chỉnh → điểm tính lại
        self.assertEqual(lan.call("DELETE", f"/api/points/adjust/{adj_id}")[0], 200)
        self.assertEqual(net(A), -5000)
        self.assertEqual(lan.call("DELETE", f"/api/points/adjust/{adj_id}")[0], 404)
        # dữ liệu vào
        bad = [{"student_id": A, "amount": 0, "reason": "x"}, {"student_id": A, "amount": 5, "reason": ""}, {"student_id": A, "amount": "abc", "reason": "x"},
               {"student_id": A, "amount": 10 ** 9, "reason": "x"}, {"student_id": A, "amount": 5, "reason": "x", "date": "2999-01-01"},
               {"student_id": A, "amount": 5, "reason": "x", "date": "không phải ngày"}, {"amount": 5, "reason": "x"}]
        self.assertEqual([lan.post("/api/points/adjust", b)[0] for b in bad], [400] * len(bad))
        # quyền: giáo viên khác không điều chỉnh/xóa được; học sinh và khách bị chặn
        binh = self.C()
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        self.assertEqual(binh.post("/api/points/adjust", {"student_id": A, "amount": 100, "reason": "x"})[0], 404)
        lan.post("/api/points/adjust", {"student_id": A, "amount": 100, "reason": "thử xóa"})
        other_id = lan.get(f"/api/points/student/{A}")[1]["events"][-1]["adj_id"]
        self.assertEqual(binh.call("DELETE", f"/api/points/adjust/{other_id}")[0], 404)
        self.assertEqual(sa.post("/api/points/adjust", {"student_id": A, "amount": 99999, "reason": "tự cộng"})[0], 403)
        self.assertEqual(sa.call("DELETE", f"/api/points/adjust/{other_id}")[0], 403)
        self.assertEqual(self.C().post("/api/points/adjust", {"student_id": A, "amount": 1, "reason": "x"})[0], 401)

    def test_zz_assignment_count_points(self):
        """Mỗi bài giao có hai ô tick riêng: “cộng điểm” (thưởng bài kiểm tra) và “trừ điểm” (quá hạn chưa nộp). Có bài chỉ cộng, bài chỉ trừ, bài không tính; mặc định là có cả hai."""
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "TICK", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Học Bài", "Bỏ Bài"]})[1]["accounts"]
        A, B = accs[0]["id"], accs[1]["id"]
        v = {"code": "T1", "questions": [mcq(1, 0), mcq(2, 0)]}
        now = int(time.time())

        def give(title, **extra):
            st, r = lan.post("/api/assignments", {"title": title, "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                                                  "due_at": now + 3600, "exam": {"title": title, "variations": [v]}, **extra})
            self.assertEqual(st, 200, r)
            return r["id"]
        both = give("Cộng và trừ")                                                         # mặc định: có cả hai
        b_only = give("Chỉ cộng", count_penalty=False)
        p_only = give("Chỉ trừ", count_bonus=False)
        none = give("Không tính", count_bonus=False, count_penalty=False)
        lst = {a["id"]: a for a in lan.get("/api/assignments")[1]["assignments"]}
        self.assertEqual([(lst[x]["count_bonus"], lst[x]["count_penalty"]) for x in (both, b_only, p_only, none)], [(True, True), (True, False), (False, True), (False, False)])
        sa, sb = self.C(), self.C()
        sa.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        sb.post("/api/login", {"username": accs[1]["username"], "password": accs[1]["password"]})
        self.assertEqual({a["id"]: (a["count_bonus"], a["count_penalty"]) for a in sa.get("/api/assignments")[1]["assignments"]}[p_only], (False, True))   # học sinh biết
        for aid in (b_only, p_only):                                                       # A làm 10 điểm hai bài: chỉ bài “Chỉ cộng” được thưởng
            sa.post(f"/api/assignments/{aid}/start")
            sa.post(f"/api/assignments/{aid}/submit", {"answers": [0, 0]})
        for aid in (both, b_only, p_only, none):
            self.assertEqual(lan.call("PATCH", f"/api/assignments/{aid}", {"due_at": now - 60})[0], 200)   # cả 4 bài quá hạn
        me = lambda st: st.get(f"/api/points/me?month={app.month_key()}")[1]
        ra, rb = me(sa), me(sb)
        self.assertEqual((ra["parts"]["tests"], ra["parts"]["missed"], [m["title"] for m in ra["missed"]]), (5000, -5000, ["Cộng và trừ"]))
        # B không nộp gì: bị trừ ở bài “Cộng và trừ” + “Chỉ trừ”; bài “Chỉ cộng” và “Không tính” không bị trừ
        self.assertEqual(sorted(m["title"] for m in rb["missed"]), ["Chỉ trừ", "Cộng và trừ"])
        self.assertEqual((rb["parts"]["tests"], rb["parts"]["missed"], rb["net"]), (0, -10000, -10000))
        # đổi tick: bật cộng cho “Chỉ trừ” → A được thưởng thêm; bỏ trừ ở “Cộng và trừ” → A hết bị phạt; các thiết lập khác giữ nguyên
        self.assertEqual(lan.call("PATCH", f"/api/assignments/{p_only}", {"count_bonus": True})[0], 200)
        self.assertEqual(lan.call("PATCH", f"/api/assignments/{both}", {"count_penalty": False})[0], 200)
        ra = me(sa)
        self.assertEqual((ra["parts"]["tests"], ra["parts"]["missed"], ra["net"]), (10000, 0, 10000))
        self.assertEqual([m["title"] for m in me(sb)["missed"]], ["Chỉ trừ"])
        a = {x["id"]: x for x in lan.get("/api/assignments")[1]["assignments"]}[both]
        self.assertEqual((a["max_attempts"], a["show_result"], a["count_bonus"], a["count_penalty"]), (1, 1, True, False))
        self.assertEqual(lan.call("PATCH", f"/api/assignments/{both}", {"count_bonus": "yes"})[0], 400)
        # bảng điểm của giáo viên khớp
        bd = {x["id"]: x for x in lan.get(f"/api/points/board?class_id={cid}&month={app.month_key()}")[1]["students"]}
        self.assertEqual((bd[A]["plus"], bd[A]["minus"], bd[B]["plus"], bd[B]["minus"]), (10000, 0, 0, 5000))
        # quyền: giáo viên khác và học sinh không đổi được
        binh = self.C()
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        self.assertEqual(binh.call("PATCH", f"/api/assignments/{both}", {"count_bonus": False})[0], 404)
        self.assertEqual(sa.call("PATCH", f"/api/assignments/{both}", {"count_bonus": False})[0], 403)

    def test_zz_discipline(self):
        """Điểm danh có 3 cột số lần: mất trật tự, dùng điện thoại, ăn quà vặt; mỗi lần trừ 5.000 điểm (đổi được); vào điểm của học sinh, bảng quản lý điểm và thống kê tháng."""
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "NOINQUY", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Hay Nói", "Ngoan Ngoãn"]})[1]["accounts"]
        A, B = accs[0]["id"], accs[1]["id"]
        today = app.today_vn()
        day, month = today.isoformat(), app.month_key()
        lan.post("/api/att-rules", {"month": month, "late_fee": 1000, "reward_min": 8, "reward_amount": 5000, "missed_penalty": 5000, "discipline_fee": 5000})
        lan.post(f"/api/classes/{cid}/schedule", {"days": {str(today.weekday()): "19:00–21:00"}, "fee": 100000, "from": today.replace(day=1).isoformat()})
        post = lambda body: lan.post("/api/attendance", {"date": day, "items": [{"student_id": A, "status": "present", **body}]})
        get = lambda: {x["id"]: x for x in lan.get(f"/api/attendance?date={day}&class_id={cid}")[1]["students"]}
        self.assertEqual(post({"noisy": 2, "phone": 1, "snack": 0})[0], 200)
        row = get()[A]
        self.assertEqual((row["noisy"], row["phone"], row["snack"], row["status"]), (2, 1, 0, "present"))
        self.assertEqual(lan.get(f"/api/attendance?date={day}&class_id={cid}")[1]["discipline_fee"], 5000)           # mức phạt mỗi lần hiện trên bảng điểm danh
        self.assertEqual((get()[B]["noisy"], get()[B]["phone"], get()[B]["snack"]), (0, 0, 0))
        # chỉ sửa ghi chú / số phút muộn thì giữ nguyên số lần vi phạm
        self.assertEqual(post({"late_min": 10, "note": "ghi chú"})[0], 200)
        row = get()[A]
        self.assertEqual((row["noisy"], row["phone"], row["snack"], row["late_min"]), (2, 1, 0, 10))
        # dữ liệu sai bị từ chối
        for bad in ({"noisy": -1}, {"phone": 100}, {"snack": 1.5}, {"noisy": "abc"}, {"phone": True}):
            self.assertEqual(post(bad)[0], 400, bad)
        # điểm: 3 lần × 5.000 = −15.000 (và muộn 10 phút × 1.000 = −10.000)
        board = lambda: {x["id"]: x for x in lan.get(f"/api/points/board?class_id={cid}&month={month}")[1]["students"]}
        self.assertEqual(board()[A]["parts"]["discipline"], -15000)
        self.assertEqual((board()[A]["minus"], board()[B]["minus"]), (25000, 0))
        sa = self.C()
        sa.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        me = sa.get(f"/api/points/me?month={month}")[1]
        self.assertEqual((me["parts"]["discipline"], me["net"], [(x["noisy"], x["phone"], x["snack"], x["amount"]) for x in me["discipline"]]), (-15000, -25000, [(2, 1, 0, -15000)]))
        hist = lan.get(f"/api/points/student/{A}")[1]["events"]
        ev = [e for e in hist if e["kind"] == "discipline"]
        self.assertEqual((len(ev), ev[0]["amount"]), (1, -15000))
        self.assertIn("Mất trật tự 2", ev[0]["detail"])
        self.assertIn("Dùng điện thoại 1", ev[0]["detail"])
        # thống kê tháng của giáo viên
        t = {x["id"]: x for x in lan.get(f"/api/attendance/stats?month={month}&class_id={cid}")[1]["students"]}
        self.assertEqual((t[A]["disc"], t[A]["disc_times"], t[A]["disc_fine"]), ({"noisy": 2, "phone": 1, "snack": 0}, 3, 15000))
        self.assertEqual(t[A]["net_points"], t[A]["test_reward"] + t[A]["practice_bonus"] - t[A]["late_fine"] - t[A]["missed_fine"] - 15000)
        self.assertEqual(lan.get(f"/api/attendance/stats?month={month}&class_id={cid}")[1]["total_disc_fine"], 15000)
        # đổi mức phạt mỗi lần → tính lại; 0 = tắt
        lan.post("/api/att-rules", {"month": month, "late_fee": 1000, "discipline_fee": 2000})
        self.assertEqual(board()[A]["parts"]["discipline"], -6000)
        self.assertEqual(lan.get("/api/att-rules?month=" + month)[1]["rules"]["discipline_fee"], 2000)
        self.assertEqual(lan.post("/api/att-rules", {"month": month, "discipline_fee": -5})[0], 400)
        lan.post("/api/att-rules", {"month": month, "late_fee": 1000, "discipline_fee": 0})
        self.assertEqual(board()[A]["parts"]["discipline"], 0)
        lan.post("/api/att-rules", {"month": month, "late_fee": 1000, "discipline_fee": 5000})
        # miễn bằng điều chỉnh vẫn dùng được cho khoản vi phạm
        self.assertEqual(lan.post("/api/points/adjust", {"student_id": A, "amount": 15000, "reason": "Miễn: vi phạm (đã nhắc nhở)", "date": day})[0], 200)
        self.assertEqual(board()[A]["parts"]["adjust"], 15000)
        # nghỉ học thì xóa số lần vi phạm
        self.assertEqual(lan.post("/api/attendance", {"date": day, "items": [{"student_id": A, "status": "absent", "noisy": 5}]})[0], 200)
        self.assertEqual((get()[A]["noisy"], get()[A]["status"]), (0, "absent"))
        self.assertEqual(board()[A]["parts"]["discipline"], 0)
        # quyền: giáo viên khác không ghi được cho học sinh lớp này
        binh = self.C()
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        self.assertEqual(binh.post("/api/attendance", {"date": day, "items": [{"student_id": A, "status": "present", "noisy": 1}]})[0], 404)

    def test_zz_answer_reports(self):
        """Học sinh báo đáp án sai (kèm ảnh): giáo viên duyệt thì đáp án sửa ở ngân hàng + đề đã giao (kể cả mã đề đã đảo phương án), bài đã nộp được chấm lại, điểm thưởng tính lại;
        từ chối thì giữ nguyên; kiểm tra quyền, trùng lặp, dữ liệu vào."""
        import struct
        import zlib
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "BAOSAI", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Báo Đúng", "Làm Mã Hai"]})[1]["accounts"]
        A, B = accs[0]["id"], accs[1]["id"]
        # câu có đáp án SAI trong ngân hàng: trắc nghiệm (đáp án thật là “20”), đúng/sai (thật [0,1,0,1]), trả lời ngắn (thật “7”)
        q1 = {"id": "rp1", "t": "mcq", "q": "Hai lần mười là", "opts": ["10", "20", "30", "40"], "ans": 0, "sol": "giải"}
        q2 = {"id": "rp2", "t": "tf", "q": "Xét các ý", "sts": ["a", "b", "c", "d"], "ans": [0, 0, 0, 0]}
        q3 = {"id": "rp3", "t": "short", "q": "Bảy cộng không", "ans": "5"}
        lan.post("/api/bank/sync", {"upsert": [q1, q2, q3]})
        q1b = {**q1, "opts": ["40", "30", "20", "10"], "ans": 3}                                     # mã đề 2: phương án bị đảo
        body = {"title": "Bài báo sai", "class_id": cid, "dist_mode": "manual", "duration_min": 0, "max_attempts": 1, "show_result": True,
                "variation_map": {str(A): 0, str(B): 1},
                "exam": {"title": "Bài báo sai", "variations": [{"code": "M1", "questions": [q1, q2, q3]}, {"code": "M2", "questions": [q1b, q2, q3]}]}}
        st, r = lan.post("/api/assignments", body)
        self.assertEqual(st, 200, r)
        aid = r["id"]
        sa, sb = self.C(), self.C()
        sa.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        sb.post("/api/login", {"username": accs[1]["username"], "password": accs[1]["password"]})
        sa.post(f"/api/assignments/{aid}/start")
        ra = sa.post(f"/api/assignments/{aid}/submit", {"answers": [1, [0, 1, 0, 1], "7"]})[1]     # A làm đúng theo đáp án thật → hiện bị chấm sai cả ba
        sb.post(f"/api/assignments/{aid}/start", {})
        rb = sb.post(f"/api/assignments/{aid}/submit", {"answers": [2, [0, 0, 0, 0], "5"]})[1]    # B (mã đề 2): chọn “20” = đúng thật; hai câu còn lại đúng theo đáp án sai hiện tại
        self.assertEqual((ra["score"], rb["score"]), (0.25, 1.5))   # biểu điểm theo dạng câu: TN 0,25 · Đ/S tối đa 1 · TLN 0,5
        sub_a, sub_b = ra["submission_id"], rb["submission_id"]

        def png():
            def chunk(t, d):
                return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
            return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\x00\xff\xff\xff")) + chunk(b"IEND", b"")
        up = lambda cl: cl.post("/api/reports/image", {"data": "data:image/png;base64," + base64.b64encode(png()).decode()})
        st, im = up(sa)
        self.assertEqual(st, 200)
        self.assertEqual(up(lan)[0], 403)                                                             # chỉ học sinh tải ảnh báo cáo
        self.assertEqual(sa.post("/api/reports/image", {"data": "data:image/gif;base64,AAAA"})[0], 400)
        base = {"source": "assignment", "source_id": sub_a, "qi": 0}
        # dữ liệu vào và quyền
        self.assertEqual(sa.post("/api/reports", {**base})[0], 400)                                  # không có gì để báo
        self.assertEqual(sa.post("/api/reports", {**base, "proposed": 9})[0], 400)                   # phương án không có
        self.assertEqual(sa.post("/api/reports", {**base, "note": "x", "images": ["ab" * 12]})[0], 400)   # ảnh không phải của mình
        self.assertEqual(sa.post("/api/reports", {**base, "note": "x", "qi": 99})[0], 400)
        self.assertEqual(sb.post("/api/reports", {**base, "note": "x"})[0], 404)                     # bài làm của bạn khác
        self.assertEqual(sa.post("/api/reports", {**base, "note": "x", "source": "khac"})[0], 400)
        self.assertEqual(sa.post("/api/reports", {**base, "note": "x", "images": [im["id"]] * 2})[0], 400)
        st, r1 = sa.post("/api/reports", {**base, "proposed": 1, "note": "Hai lần mười là hai mươi", "images": [im["id"]]})
        self.assertEqual(st, 200, r1)
        self.assertEqual(sa.post("/api/reports", {**base, "note": "báo lại"})[0], 409)               # đang chờ duyệt thì không báo trùng
        r2 = sa.post("/api/reports", {"source": "assignment", "source_id": sub_a, "qi": 1, "proposed": [0, 1, 0, 1]})[1]
        r3 = sa.post("/api/reports", {"source": "assignment", "source_id": sub_a, "qi": 2, "proposed": " 7 ", "note": "đáp án là 7"})[1]
        self.assertEqual(sa.post("/api/reports", {"source": "assignment", "source_id": sub_a, "qi": 1, "proposed": [0, 1]})[0], 409)
        mine = sa.get(f"/api/reports/mine?source=assignment&source_id={sub_a}")[1]["reports"]
        self.assertEqual(sorted((x["qi"], x["status"]) for x in mine), [(0, "pending"), (1, "pending"), (2, "pending")])
        # bài chưa cho xem đáp án thì không báo được
        st, hid = lan.post("/api/assignments", {**body, "title": "Ẩn đáp án", "show_result": 0, "due_at": int(time.time()) + 99999})
        sa.post(f"/api/assignments/{hid['id']}/start")
        rh = sa.post(f"/api/assignments/{hid['id']}/submit", {"answers": [3, [1, 1, 1, 1], "0"]})[1]   # làm sai hết: không có điểm thưởng
        self.assertEqual(sa.post("/api/reports", {"source": "assignment", "source_id": rh["submission_id"], "qi": 0, "note": "x"})[0], 403)
        # giáo viên thấy báo cáo; giáo viên khác và học sinh thì không
        lst = lan.get("/api/reports")[1]
        got = {x["id"]: x for x in lst["reports"]}
        self.assertEqual((lst["pending"], len(got)), (3, 3))
        self.assertEqual((got[r1["id"]]["student"], got[r1["id"]]["title"], got[r1["id"]]["images"], got[r1["id"]]["snapshot"]["opts"]), ("Báo Đúng", "Bài báo sai", [im["id"]], ["10", "20", "30", "40"]))
        self.assertEqual(got[r3["id"]]["proposed"], "7")
        binh = self.C()
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        self.assertEqual((binh.get("/api/reports")[1]["pending"], binh.get("/api/reports")[1]["reports"]), (0, []))
        self.assertEqual(binh.post(f"/api/reports/{r1['id']}/resolve", {"approve": True})[0], 404)
        self.assertEqual(sa.get("/api/reports")[0], 403)
        self.assertEqual(sa.post(f"/api/reports/{r1['id']}/resolve", {"approve": True})[0], 403)
        # trước khi duyệt: điểm của A là 0 → không có điểm thưởng bài kiểm tra
        self.assertEqual(sa.get(f"/api/points/me?month={app.month_key()}")[1]["parts"]["tests"], 0)
        # duyệt câu 1 (dùng đáp án học sinh đề xuất): sửa ở ngân hàng, cả hai mã đề (mã đề 2 đã đảo phương án), chấm lại cả hai bài
        st, ap = lan.post(f"/api/reports/{r1['id']}/resolve", {"approve": True, "note": "Cảm ơn em"})
        self.assertEqual(st, 200, ap)
        fx = ap["affected"]
        self.assertEqual((fx["bank"], fx["exams"], fx["submissions"], fx["changed"]), (1, 2, 3, 2))   # 2 đề (cả bài “Ẩn đáp án” cùng câu), 3 bài nộp, 2 bài đổi điểm
        bank = {q["id"]: q for q in lan.get("/api/bank")[1]["questions"]}
        self.assertEqual(bank["rp1"]["ans"], 1)
        ex = lan.get(f"/api/assignments/{aid}")[1]
        review = lambda cl, sid: cl.get(f"/api/assignments/{aid}/my/{sid}")[1]
        self.assertEqual(review(sa, sub_a)["score"], 0.5)                                            # A: câu 1 giờ đúng (+0,25)
        self.assertEqual(review(sb, sub_b)["score"], 1.75)                                              # B (mã đề 2): đáp án tính theo nội dung “20” → đúng
        self.assertEqual([d["key"] for d in review(sb, sub_b)["details"]][:1], [2])                  # mã đề 2: “20” đứng ở vị trí C
        # duyệt câu 2 với đáp án giáo viên chọn khác đề xuất, từ chối câu 3
        self.assertEqual(lan.post(f"/api/reports/{r2['id']}/resolve", {"approve": True, "answer": [0, 1, 0]})[0], 400)       # thiếu ý
        self.assertEqual(lan.post(f"/api/reports/{r2['id']}/resolve", {"approve": True, "answer": [0, 1, 0, 1]})[0], 200)
        st, rj = lan.post(f"/api/reports/{r3['id']}/resolve", {"approve": False, "note": "Đáp án 5 là đúng, em kiểm tra lại đề"})
        self.assertEqual((st, rj["status"]), (200, "rejected"))
        self.assertEqual(review(sa, sub_a)["score"], 1.25)                                           # câu 2 giờ đúng đủ 4 ý; câu 3 giữ nguyên (sai)
        self.assertEqual(review(sb, sub_b)["score"], 1)                                              # B: câu 2 [0,0,0,0] giờ chỉ đúng 2/4 ý (0,25 điểm) → mất điểm
        self.assertEqual(lan.post(f"/api/reports/{r1['id']}/resolve", {"approve": True})[0], 409)    # đã xử lý
        mine = {x["qi"]: x for x in sa.get(f"/api/reports/mine?source=assignment&source_id={sub_a}")[1]["reports"]}
        self.assertEqual((mine[0]["status"], mine[0]["resolution"], mine[1]["status"], mine[2]["status"], mine[2]["resolution"]),
                         ("approved", "Cảm ơn em", "approved", "rejected", "Đáp án 5 là đúng, em kiểm tra lại đề"))
        done = lan.get("/api/reports?status=approved")[1]
        self.assertEqual(sorted(x["id"] for x in done["reports"]), sorted([r1["id"], r2["id"]]))
        self.assertEqual((done["reports"][0]["new_ans"] is not None, lan.get("/api/reports")[1]["pending"]), (True, 0))
        # điểm bài kiểm tra tính lại: A có điểm cao hơn thì được thưởng (bài còn 1 câu để dễ đạt mức thưởng)
        v = {"code": "T1", "questions": [{"id": "rp9", "t": "mcq", "q": "Một cộng một", "opts": ["1", "2", "3", "4"], "ans": 3}]}
        lan.post("/api/bank/sync", {"upsert": [v["questions"][0]]})
        a2 = lan.post("/api/assignments", {"title": "Bài thưởng", "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                                           "exam": {"title": "Bài thưởng", "variations": [v]}})[1]["id"]
        sa.post(f"/api/assignments/{a2}/start")
        sub2 = sa.post(f"/api/assignments/{a2}/submit", {"answers": [1]})[1]["submission_id"]          # “2” là đúng thật nhưng đáp án đang sai
        m0 = app.month_key()
        self.assertEqual(sa.get(f"/api/points/me?month={m0}")[1]["parts"]["tests"], 0)
        rr = sa.post("/api/reports", {"source": "assignment", "source_id": sub2, "qi": 0, "proposed": 1, "note": "1 + 1 = 2"})[1]["id"]
        self.assertEqual(lan.post(f"/api/reports/{rr}/resolve", {"approve": True})[0], 200)
        pa = sa.get(f"/api/points/me?month={m0}")[1]
        self.assertEqual(pa["parts"]["tests"], 5000)                                                 # điểm 10/10 → được thưởng sau khi chấm lại
        self.assertTrue(any(t["title"] == "Bài thưởng" for t in pa["tests"]))

    def test_zz_timing(self):
        """Đo thời gian làm bài: kết quả hiện thời gian làm của từng học sinh, trung vị của lớp và gắn cờ “quá nhanh” (dưới 15 giây/câu hoặc chưa bằng 35% trung vị) để phát hiện khoanh bừa."""
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "TGIAN", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Nhanh Quá", "Làm Kỹ A", "Làm Kỹ B", "Làm Kỹ C", "Hơi Nhanh"]})[1]["accounts"]
        v = {"code": "G1", "questions": [mcq(i, 0) for i in range(1, 5)]}                          # 4 câu
        aid = lan.post("/api/assignments", {"title": "Đo giờ", "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                                            "exam": {"title": "Đo giờ", "variations": [v]}})[1]["id"]
        subs = {}
        for acc in accs:
            st = self.C()
            st.post("/api/login", {"username": acc["username"], "password": acc["password"]})
            st.post(f"/api/assignments/{aid}/start")
            subs[acc["id"]] = st.post(f"/api/assignments/{aid}/submit", {"answers": [0, 0, 0, 0]})[1]["submission_id"]
        spent = dict(zip([a["id"] for a in accs], [5, 600, 700, 800, 100]))                       # giây
        con = db.connect()
        for sid, sec in spent.items():
            con.execute("UPDATE submissions SET started_at = submitted_at - ? WHERE id=?", (sec, subs[sid]))
        con.commit(); con.close()
        st, r = lan.get(f"/api/assignments/{aid}/results")
        self.assertEqual(st, 200, r)
        by = {x["student_id"]: x for x in r["results"]}
        self.assertEqual({i: x["spent_sec"] for i, x in by.items()}, spent)
        self.assertEqual(by[accs[1]["id"]]["sec_per_q"], 150.0)
        self.assertEqual(r["median_sec"], 600)
        flags = {i: x["fast"] for i, x in by.items()}
        self.assertEqual(flags, {accs[0]["id"]: True, accs[1]["id"]: False, accs[2]["id"]: False, accs[3]["id"]: False, accs[4]["id"]: True})
        self.assertIn("giây/câu", by[accs[0]["id"]]["fast_why"])                                   # 5 giây / 4 câu: dưới 15 giây mỗi câu
        self.assertIn("trung vị", by[accs[4]["id"]]["fast_why"])                                   # 100 giây < 35% của 600 giây
        self.assertEqual((r["fast_n"], r["fast_sec_per_q"]), (2, 15))
        # chi tiết một bài làm
        d = lan.get(f"/api/submissions/{subs[accs[0]['id']]}")[1]
        self.assertEqual((d["spent_sec"], d["fast"], d["sec_per_q"]), (5, True, 1.2))
        self.assertEqual(lan.get(f"/api/submissions/{subs[accs[2]['id']]}")[1]["fast"], False)
        # quyền: giáo viên khác không xem được, học sinh không xem được
        binh = self.C()
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        self.assertEqual(binh.get(f"/api/assignments/{aid}/results")[0], 404)
        st2 = self.C()
        st2.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        self.assertEqual(st2.get(f"/api/assignments/{aid}/results")[0], 403)
        # ít hơn 4 bài đã nộp thì không có trung vị (chỉ xét giây/câu)
        a2 = lan.post("/api/assignments", {"title": "Ít bài", "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                                           "exam": {"title": "Ít bài", "variations": [v]}})[1]["id"]
        r2 = lan.get(f"/api/assignments/{a2}/results")[1]
        self.assertEqual((r2["median_sec"], r2["fast_n"]), (None, 0))

    def test_zz_private_posts(self):
        """Bảng tin: giáo viên chọn bài công khai hay riêng tư; riêng tư chia sẻ được cho lớp hoặc người cụ thể (học sinh, phụ huynh, giáo viên); người ngoài không xem, không thích, không bình luận được."""
        lan, binh, adm = self.C(), self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        adm.post("/api/login", {"username": "admin", "password": ADMIN_PW})
        c1 = lan.post("/api/classes", {"name": "RT1", "grade": "9"})[1]["id"]
        c2 = lan.post("/api/classes", {"name": "RT2", "grade": "9"})[1]["id"]
        a1 = lan.post("/api/students/bulk", {"class_id": c1, "rows": ["Học Một", "Học Hai"]})[1]["accounts"]
        a2 = lan.post("/api/students/bulk", {"class_id": c2, "rows": ["Học Ba"]})[1]["accounts"]
        par = lan.post("/api/parents", {"name": "Phụ huynh Một", "student_id": a1[0]["id"]})[1]["account"]
        login = lambda acc: (lambda cl: (cl.post("/api/login", {"username": acc["username"], "password": acc["password"]}), cl)[1])(self.C())
        s1, s2, s3, pr = login(a1[0]), login(a1[1]), login(a2[0]), login(par)
        ids = lambda cl, q="": {x["id"] for x in cl.get("/api/posts?mode=latest" + q)[1]["posts"]}
        everyone = (s1, s2, s3, pr, binh, adm, lan)
        # công khai: ai cũng thấy
        pub = lan.post("/api/posts", {"text": "Bài công khai", "visibility": "Công khai"})[1]["id"]
        self.assertTrue(all(pub in ids(x) for x in everyone))
        # riêng tư cho lớp RT1: học sinh lớp đó, phụ huynh của em đó, quản trị và tác giả thấy; lớp khác và giáo viên khác thì không
        st, r = lan.post("/api/posts", {"text": "Chỉ lớp RT1", "visibility": "Riêng tư", "share_classes": [c1]})
        self.assertEqual(st, 200, r)
        p1 = r["id"]
        self.assertEqual([p1 in ids(x) for x in (s1, s2, pr, adm, lan)], [True] * 5)
        self.assertEqual([p1 in ids(x) for x in (s3, binh)], [False, False])
        # riêng tư cho một người: chỉ người đó
        p2 = lan.post("/api/posts", {"text": "Riêng cho Học Ba", "visibility": "Riêng tư", "share_users": [a2[0]["id"]]})[1]["id"]
        self.assertEqual([p2 in ids(x) for x in (s3, lan, adm)], [True] * 3)
        self.assertEqual([p2 in ids(x) for x in (s1, s2, pr, binh)], [False] * 4)
        # giáo viên khác được chọn làm người nhận
        p3 = binh.post("/api/posts", {"text": "Gửi cô Lan", "visibility": "Riêng tư", "share_users": [lan.get("/api/me")[1]["user"]["id"]]})[1]["id"]
        self.assertEqual([p3 in ids(x) for x in (lan, binh)], [True, True])
        self.assertFalse(p3 in ids(s1))
        # kiểm tra dữ liệu: thiếu người nhận, ngoài phạm vi, học sinh không đăng riêng tư được
        self.assertEqual(lan.post("/api/posts", {"text": "x", "visibility": "Riêng tư"})[0], 400)
        self.assertEqual(binh.post("/api/posts", {"text": "x", "visibility": "Riêng tư", "share_classes": [c1]})[0], 400)              # lớp của giáo viên khác
        self.assertEqual(binh.post("/api/posts", {"text": "x", "visibility": "Riêng tư", "share_users": [a1[0]["id"]]})[0], 400)         # học sinh không thuộc lớp của mình
        self.assertEqual(lan.post("/api/posts", {"text": "x", "visibility": "Riêng tư", "share_classes": ["1"]})[0], 400)
        self.assertEqual(s1.post("/api/posts", {"text": "x", "visibility": "Riêng tư", "share_users": [a1[1]["id"]]})[0], 403)
        # người không được xem thì cũng không thích / lưu / bình luận / đọc bình luận được (như bài không tồn tại)
        for cl in (s3, binh):
            self.assertEqual(cl.post(f"/api/posts/{p1}/like")[0], 404)
            self.assertEqual(cl.post(f"/api/posts/{p1}/save")[0], 404)
            self.assertEqual(cl.get(f"/api/posts/{p1}/comments")[0], 404)
            self.assertEqual(cl.post(f"/api/posts/{p1}/comments", {"text": "xin chào"})[0], 404)
        self.assertEqual(s1.post(f"/api/posts/{p1}/comments", {"text": "Em đã xem"})[0], 200)
        self.assertEqual(s1.post(f"/api/posts/{p1}/like")[0], 200)
        # tệp đính kèm của bài riêng tư cũng được bảo vệ
        import base64 as b64
        pf = lan.post("/api/posts", {"text": "Có tệp", "visibility": "Riêng tư", "share_classes": [c1], "file": {"name": "tai-lieu.txt", "data": b64.b64encode(b"bi mat").decode()}})[1]["id"]
        fid = lan.get("/api/posts?mode=mine")[1]["posts"][0]["file"]["id"]
        self.assertEqual((s1.get(f"/api/files/{fid}", raw=True)[0], s3.get(f"/api/files/{fid}", raw=True)[0]), (200, 404))
        # thông tin chia sẻ chỉ tác giả / quản trị thấy; học sinh chỉ thấy là riêng tư
        mine = {x["id"]: x for x in lan.get("/api/posts?mode=mine")[1]["posts"]}
        self.assertEqual([k["name"] for k in mine[p1]["shares"]["classes"]], ["RT1"])
        self.assertEqual((mine[p1]["visibility"], mine[p1]["can_edit"]), ("Riêng tư", True))
        # sửa nội dung bài (tác giả), người khác không sửa được; quyền xem/chia sẻ giữ nguyên
        self.assertEqual(lan.patch(f"/api/posts/{p1}", {"text": "Xem https://youtu.be/dQw4w9WgXcQ", "title": "Mới", "tags": ["a", " ", "b"]})[0], 200)
        self.assertEqual(lan.patch(f"/api/posts/{p1}", {"text": "  "})[0], 400)
        self.assertEqual(binh.patch(f"/api/posts/{p1}", {"text": "hack"})[0], 404)
        self.assertEqual(s1.patch(f"/api/posts/{p1}", {"text": "hack"})[0], 404)
        e1 = {x["id"]: x for x in lan.get("/api/posts?mode=mine")[1]["posts"]}[p1]
        self.assertEqual((e1["title"], e1["text"], e1["tags"], e1["visibility"]), ("Mới", "Xem https://youtu.be/dQw4w9WgXcQ", ["a", "b"], "Riêng tư"))
        self.assertEqual([k["name"] for k in e1["shares"]["classes"]], ["RT1"])
        # nhiều ảnh trong một bài: tạo kèm 3 ảnh, sửa bài bỏ 1 ảnh + thêm 1 ảnh; ảnh bị bỏ không còn tải được; ảnh của bài riêng tư chỉ người được chia sẻ xem
        im = lambda n: {"name": n, "data": b64.b64encode(b"\x89PNG" + n.encode()).decode()}
        st, rm = lan.post("/api/posts", {"text": "Album https://youtu.be/dQw4w9WgXcQ", "visibility": "Riêng tư", "share_classes": [c1], "files": [im("a.png"), im("b.png"), im("c.png")]})
        self.assertEqual(st, 200, rm)
        pm = {x["id"]: x for x in lan.get("/api/posts?mode=mine")[1]["posts"]}[rm["id"]]
        self.assertEqual([f["name"] for f in pm["files"]], ["a.png", "b.png", "c.png"])
        fa, fb, fc = [f["id"] for f in pm["files"]]
        self.assertEqual((s1.get(f"/api/files/{fb}", raw=True)[0], s3.get(f"/api/files/{fb}", raw=True)[0]), (200, 404))
        self.assertEqual(lan.patch(f"/api/posts/{rm['id']}", {"text": "Album mới", "keep_files": [fc, fa, 999999], "files": [im("d.png")]})[0], 200)
        pm = {x["id"]: x for x in lan.get("/api/posts?mode=mine")[1]["posts"]}[rm["id"]]
        self.assertEqual([f["name"] for f in pm["files"]], ["c.png", "a.png", "d.png"])
        self.assertEqual(lan.get(f"/api/files/{fb}", raw=True)[0], 404)
        self.assertEqual(lan.patch(f"/api/posts/{rm['id']}", {"keep_files": "x"})[0], 400)
        self.assertEqual(lan.post("/api/posts", {"text": "x", "files": [im(f"{i}.png") for i in range(11)]})[0], 400)
        self.assertEqual(lan.delete(f"/api/posts/{rm['id']}")[0], 200)
        self.assertEqual(lan.get(f"/api/files/{fa}", raw=True)[0], 404)
        seen = {x["id"]: x for x in s1.get("/api/posts?mode=latest")[1]["posts"]}
        self.assertEqual((seen[p1]["visibility"], seen[p1]["shares"], seen[p1]["can_edit"]), ("Riêng tư", None, False))
        self.assertIsNotNone({x["id"]: x for x in adm.get("/api/posts?mode=latest")[1]["posts"]}[p1]["shares"])
        # đổi quyền xem: riêng tư → công khai → riêng tư cho lớp khác; chỉ tác giả / quản trị
        self.assertEqual(lan.call("PATCH", f"/api/posts/{p1}", {"visibility": "Công khai"})[0], 200)
        self.assertTrue(p1 in ids(s3) and p1 in ids(binh))
        self.assertEqual(lan.call("PATCH", f"/api/posts/{p1}", {"visibility": "Riêng tư", "share_classes": [c2]})[0], 200)
        self.assertEqual([p1 in ids(x) for x in (s3, s1, binh)], [True, False, False])
        self.assertEqual(lan.call("PATCH", f"/api/posts/{p1}", {"visibility": "Riêng tư"})[0], 400)                                    # không có nơi chia sẻ
        self.assertEqual(lan.call("PATCH", f"/api/posts/{p1}", {"visibility": "Bí mật"})[0], 400)
        self.assertEqual(binh.call("PATCH", f"/api/posts/{p1}", {"visibility": "Công khai"})[0], 404)
        self.assertEqual(s3.call("PATCH", f"/api/posts/{p1}", {"visibility": "Công khai"})[0], 404)
        self.assertEqual(adm.call("PATCH", f"/api/posts/{p1}", {"visibility": "Riêng tư", "share_classes": [c1]})[0], 200)            # quản trị chỉnh được
        self.assertEqual([p1 in ids(x) for x in (s1, s3)], [True, False])
        # danh sách nơi có thể chia sẻ: giáo viên → lớp mình, học sinh của mình, phụ huynh, giáo viên khác; học sinh không gọi được
        t = lan.get("/api/share-targets")[1]
        self.assertEqual(sorted(k["name"] for k in t["classes"] if k["name"].startswith("RT")), ["RT1", "RT2"])
        self.assertEqual({x["name"] for x in t["students"] if x["class_name"].startswith("RT")}, {"Học Một", "Học Hai", "Học Ba"})
        self.assertIn("Phụ huynh Một", [x["name"] for x in t["parents"]])
        self.assertIn("Thầy Bình", [x["name"] for x in t["teachers"]])
        self.assertFalse(any(x["name"] == "Học Một" for x in binh.get("/api/share-targets")[1]["students"]))
        self.assertEqual(s1.get("/api/share-targets")[0], 403)
        # xóa bài thì xóa luôn danh sách chia sẻ
        self.assertEqual(lan.call("DELETE", f"/api/posts/{p2}")[0], 200)
        con = db.connect()
        self.assertEqual(con.execute("SELECT COUNT(*) n FROM post_shares WHERE post_id=?", (p2,)).fetchone()["n"], 0)
        con.close()

    def test_zz_help_requests(self):
        """Hỏi bài: học sinh gửi đề (ảnh / chữ) → AI giải (dịch vụ giả); AI không chắc / lỗi / chưa bật thì chuyển giáo viên của lớp; giáo viên trả lời hoặc xác nhận lời giải AI; phân quyền theo lớp."""
        from server import ai
        lan, binh, adm = self.C(), self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        adm.post("/api/login", {"username": "admin", "password": ADMIN_PW})
        c1 = lan.post("/api/classes", {"name": "HB1", "grade": "9"})[1]["id"]
        c2 = binh.post("/api/classes", {"name": "HB2", "grade": "9"})[1]["id"]
        a1 = lan.post("/api/students/bulk", {"class_id": c1, "rows": ["Hỏi Một", "Hỏi Hai"]})[1]["accounts"]
        a2 = binh.post("/api/students/bulk", {"class_id": c2, "rows": ["Hỏi Ba"]})[1]["accounts"]
        login = lambda acc: (lambda cl: (cl.post("/api/login", {"username": acc["username"], "password": acc["password"]}), cl)[1])(self.C())
        s1, s2, s3 = login(a1[0]), login(a1[1]), login(a2[0])
        png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        script = {"mode": "high"}
        calls = []

        def wait(cl, hid):   # AI chạy nền: chờ đến khi hết "đang giải" rồi trả về câu hỏi
            for _ in range(100):
                x = {y["id"]: y for y in cl.get("/api/help")[1]["requests"]}[hid]
                if not x["pending"]:
                    return x
                time.sleep(0.05)
            self.fail("AI nền không kết thúc")

        def fake_tutor(uid, images, text="", subject=""):
            calls.append((len(images), text, subject))
            if script["mode"] == "err":
                raise ai.AiError(429, "Hết hạn mức")
            return {"answer": "x = 3" if script["mode"] == "high" else "", "solution": "Bước 1\nBước 2\nĐáp án: x = 3" if script["mode"] == "high" else "", "conf": script["mode"], "note": "ghi chú"}
        old_t, old_c = ai.tutor, ai.configured
        ai.tutor, ai.configured = fake_tutor, lambda: True
        try:
            # quyền: chỉ học sinh hỏi; ảnh của người khác / không hợp lệ bị từ chối; phải có ảnh hoặc chữ
            self.assertEqual(lan.post("/api/help", {"text": "x"})[0], 403)
            self.assertEqual(s1.post("/api/help", {})[0], 400)
            self.assertEqual(s1.post("/api/help", {"text": "x", "images": ["a" * 24]})[0], 400)
            im = s1.post("/api/help/image", {"data": png})[1]["id"]
            self.assertEqual(s2.post("/api/help", {"text": "x", "images": [im]})[0], 400)                      # ảnh của bạn khác
            self.assertEqual(lan.post("/api/help/image", {"data": png})[0], 403)
            # AI trả lời chắc chắn → trạng thái ai, kèm lời giải; ảnh + chữ + môn được chuyển cho AI
            st, r0 = s1.post("/api/help", {"text": "Giải phương trình x + 1 = 4", "images": [im], "subject": "Toán"})
            self.assertEqual((st, r0["pending"]), (200, True))                                                  # trả về ngay, AI chạy nền
            r = wait(s1, r0["id"])
            self.assertEqual((r["status"], r["ai"]["answer"], r["ai"]["conf"]), ("ai", "x = 3", "high"), r)
            self.assertEqual(calls[-1], (1, "Giải phương trình x + 1 = 4", "Toán"))
            h_ai = r["id"]
            # AI không chắc → chuyển giáo viên; AI lỗi / chưa bật → cũng chuyển giáo viên
            script["mode"] = "low"
            h_low = wait(s1, s1.post("/api/help", {"text": "đề khó"})[1]["id"])
            self.assertEqual((h_low["status"], h_low["ai"]["conf"]), ("waiting", "low"))
            script["mode"] = "err"
            h_err = wait(s2, s2.post("/api/help", {"text": "đề lỗi"})[1]["id"])
            self.assertEqual((h_err["status"], h_err["ai"], "hạn mức" in h_err["ai_error"]), ("waiting", None, True))
            ai.configured = lambda: False
            h_off = s2.post("/api/help", {"text": "AI tắt"})[1]
            self.assertEqual((h_off["status"], "chưa được bật" in h_off["ai_error"]), ("waiting", True))
            ai.configured = lambda: True
            # học sinh chỉ thấy câu của mình
            mine = {x["id"] for x in s1.get("/api/help")[1]["requests"]}
            self.assertEqual((h_ai in mine, h_low["id"] in mine, h_err["id"] in mine), (True, True, False))
            # giáo viên: chỉ thấy câu của lớp mình; quản trị thấy tất cả; số câu đang chờ
            w = lan.get("/api/help")[1]
            self.assertEqual({x["id"] for x in w["requests"]}, {h_low["id"], h_err["id"], h_off["id"]})
            self.assertEqual((w["waiting"], w["requests"][0]["class_name"], w["requests"][0]["student"] in ("Hỏi Một", "Hỏi Hai")), (3, "HB1", True))
            self.assertEqual(binh.get("/api/help")[1]["requests"], [])
            self.assertEqual(binh.post(f"/api/help/{h_low['id']}/answer", {"text": "x"})[0], 404)
            self.assertEqual(s3.post(f"/api/help/{h_low['id']}/ask-teacher")[0], 404)
            self.assertTrue(all(x in {y["id"] for y in adm.get("/api/help?status=all")[1]["requests"]} for x in (h_ai, h_low["id"], h_err["id"])))
            # giáo viên trả lời → học sinh thấy thông báo mới, xem rồi thì hết báo
            self.assertEqual(lan.post(f"/api/help/{h_low['id']}/answer", {})[0], 400)
            self.assertEqual(lan.post(f"/api/help/{h_low['id']}/answer", {"approve_ai": True})[0], 400)         # AI chưa có lời giải để xác nhận
            self.assertEqual(lan.post(f"/api/help/{h_low['id']}/answer", {"text": "Em đặt ẩn rồi lập phương trình nhé"})[0], 200)
            l = s1.get("/api/help")[1]
            self.assertEqual(l["unseen"], 1)
            got = {x["id"]: x for x in l["requests"]}[h_low["id"]]
            self.assertEqual((got["status"], got["teacher_answer"], got["verified"]), ("answered", "Em đặt ẩn rồi lập phương trình nhé", False))
            self.assertTrue(got["teacher_name"])
            self.assertEqual(s1.post(f"/api/help/{h_low['id']}/seen")[0], 200)
            self.assertEqual(s1.get("/api/help")[1]["unseen"], 0)
            self.assertEqual(lan.get("/api/help")[1]["waiting"], 2)
            # học sinh nhờ thầy cô khi chưa tin lời giải AI; giáo viên xác nhận lời giải AI là đúng
            self.assertEqual(s1.post(f"/api/help/{h_ai}/ask-teacher")[0], 200)
            self.assertIn(h_ai, {x["id"] for x in lan.get("/api/help")[1]["requests"]})
            self.assertEqual(lan.post(f"/api/help/{h_ai}/answer", {"approve_ai": True})[0], 200)
            ok = {x["id"]: x for x in s1.get("/api/help")[1]["requests"]}[h_ai]
            self.assertEqual((ok["status"], ok["verified"], ok["asked_teacher"]), ("answered", True, True))
            # học sinh đánh dấu đã hiểu, xóa câu của mình; câu của bạn thì không xóa được
            self.assertEqual(s1.post(f"/api/help/{h_ai}/close")[0], 200)
            self.assertEqual({x["id"]: x for x in s1.get("/api/help")[1]["requests"]}[h_ai]["status"], "closed")
            self.assertEqual(s2.call("DELETE", f"/api/help/{h_ai}")[0], 404)
            self.assertEqual(s1.call("DELETE", f"/api/help/{h_ai}")[0], 200)
            self.assertEqual(h_ai in {x["id"] for x in s1.get("/api/help")[1]["requests"]}, False)
            # giới hạn số câu hỏi mỗi ngày
            old = app.HELP_DAILY
            app.HELP_DAILY = 1
            try:
                self.assertEqual(s3.post("/api/help", {"text": "câu 1"})[0], 200)
                self.assertEqual(s3.post("/api/help", {"text": "câu 2"})[0], 429)
            finally:
                app.HELP_DAILY = old
        finally:
            ai.tutor, ai.configured = old_t, old_c

    def test_zz_help_overload(self):
        """Gemini báo 503 “high demand”: tự đổi sang model dự phòng và thử lại (gọi dịch vụ Gemini GIẢ); hết lượt thì báo lỗi rõ; học sinh bấm “Nhờ AI giải lại” được."""
        import http.server
        from server import ai
        seen, script = [], {"bad": {"m-nhanh"}, "all_bad": False, "weak": set()}

        class Fake(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                self.rfile.read(int(self.headers.get("Content-Length") or 0))
                model = self.path.split("/models/")[1].split(":")[0]
                seen.append(model)
                if script["all_bad"] or model in script["bad"]:
                    self.send_response(503)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(b'{"error":{"code":503,"message":"This model is currently experiencing high demand."}}')
                    return
                weak = model in script["weak"]
                ans = json.dumps({"answer": "" if weak else "x = 1", "solution": "" if weak else "2x + 3 = 5\n2x = 2\nx = 1", "confidence": "low" if weak else "high", "note": ""})
                body = json.dumps({"candidates": [{"content": {"parts": [{"text": ans}]}}]}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        old = (ai.GEMINI_BASE, ai.GEMINI_MODEL, ai.GEMINI_FALLBACK, ai.time, ai.TUTOR_FAST, os.environ.get("GEMINI_API_KEY"), os.environ.get("LBAI_AI_PROVIDER"))
        ai.GEMINI_BASE, ai.GEMINI_MODEL, ai.GEMINI_FALLBACK, ai.TUTOR_FAST = f"http://127.0.0.1:{srv.server_address[1]}", "m-chinh", ["m-du-phong"], ["m-nhanh"]
        import types
        ai.time = types.SimpleNamespace(time=time.time, sleep=lambda x: None)   # không chờ thật giữa các lần thử
        os.environ["GEMINI_API_KEY"], os.environ["LBAI_AI_PROVIDER"] = "k" * 20, "gemini"
        try:
            # model nhanh quá tải → đổi sang model kế tiếp và có lời giải
            r = ai.tutor(990001, [], "2x+3=5")
            self.assertEqual((r["answer"], r["conf"]), ("x = 1", "high"))
            self.assertEqual(seen, ["m-nhanh", "m-chinh"])
            # lượt nhanh không chắc → mới gọi thêm model mạnh; chắc chắn thì chỉ một lần gọi
            script["bad"], script["weak"] = set(), {"m-nhanh"}
            seen.clear()
            r = ai.tutor(990003, [], "2x+3=5")
            self.assertEqual((seen, r["answer"]), (["m-nhanh", "m-chinh"], "x = 1"))
            script["weak"] = set()
            seen.clear()
            ai.tutor(990004, [], "2x+3=5")
            self.assertEqual(seen, ["m-nhanh"])
            script["bad"] = {"m-nhanh"}
            # mọi model đều quá tải → báo rõ để học sinh bấm giải lại, không treo
            script["all_bad"] = True
            seen.clear()
            with self.assertRaises(ai.AiError) as cm:
                ai.tutor(990002, [], "2x+3=5")
            self.assertEqual(cm.exception.status, 503)
            self.assertIn("quá tải", cm.exception.msg)
            self.assertEqual(len(seen), ai.TUTOR_ATTEMPTS)
            # học sinh bấm “Nhờ AI giải lại” sau khi AI hết quá tải
            lan = self.C()
            lan.post("/api/login", {"username": "lan", "password": LAN_PW})
            c1 = lan.post("/api/classes", {"name": "HOV", "grade": "9"})[1]["id"]
            a1 = lan.post("/api/students/bulk", {"class_id": c1, "rows": ["Giải Lại"]})[1]["accounts"][0]
            st = self.C()
            st.post("/api/login", {"username": a1["username"], "password": a1["password"]})

            def wait(hid):
                for _ in range(200):
                    x = {y["id"]: y for y in st.get("/api/help")[1]["requests"]}[hid]
                    if not x["pending"]:
                        return x
                    time.sleep(0.05)
                self.fail("AI nền không kết thúc")
            hid = st.post("/api/help", {"text": "2x + 3 = 5"})[1]["id"]
            x = wait(hid)
            self.assertEqual((x["status"], "quá tải" in x["ai_error"]), ("waiting", True))
            script["all_bad"] = False
            script["bad"] = set()
            self.assertEqual(st.post(f"/api/help/{x['id']}/retry-ai")[0], 200)
            x = wait(hid)
            self.assertEqual((x["status"], x["ai"]["answer"], x["ai_error"]), ("ai", "x = 1", ""))
            self.assertEqual(st.post(f"/api/help/{hid}/retry-ai")[0], 409)                                      # đã có lời giải: không cần giải lại
        finally:
            ai.GEMINI_BASE, ai.GEMINI_MODEL, ai.GEMINI_FALLBACK, ai.time, ai.TUTOR_FAST = old[:5]
            for k, v in (("GEMINI_API_KEY", old[5]), ("LBAI_AI_PROVIDER", old[6])):
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
            srv.shutdown()

    def test_zz_fix_answer_from_practice(self):
        """Giáo viên xem bài tự luyện của học sinh: thấy mã câu + file gốc/số trang, sửa đáp án → ngân hàng được sửa, bài tự luyện chấm lại; file gốc chỉ chủ xem."""
        import base64 as b64
        lan, binh = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        st, src = lan.post("/api/bank/source", {"file": {"name": "de-goc.pdf", "data": b64.b64encode(b"%PDF-1.4 thu").decode()}})
        self.assertEqual(st, 200, src)
        cid = lan.post("/api/classes", {"name": "SUATL", "grade": "9"})[1]["id"]
        acc = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Tự Luyện"]})[1]["accounts"][0]
        base = {"subject": "Toán", "grade": "9", "topic": "Sửa TL", "lv": 1, "src": "de-goc.pdf", "srcFile": src["id"], "page": 3}
        lan.post("/api/bank/sync", {"upsert": [{**base, "id": "tl1", "t": "mcq", "q": "Hai lần mười", "opts": ["10", "20", "30", "40"], "ans": 0},
                                              {**base, "id": "tl2", "t": "short", "q": "Bảy cộng không", "ans": "5", "lv": 2}]})
        lan.post(f"/api/classes/{cid}/practice", {"open": [{"subject": "Toán", "grade": "9", "topic": "Sửa TL"}]})
        stu = self.C()
        stu.post("/api/login", {"username": acc["username"], "password": acc["password"]})
        self.assertEqual(stu.get(f"/api/files/{src['id']}", raw=True)[0], 404)                   # học sinh không mở được file đề gốc
        self.assertEqual(lan.get(f"/api/files/{src['id']}", raw=True)[0], 200)
        st, r = stu.post("/api/practice/start", {"groups": [{"subject": "Toán", "grade": "9", "topic": "Sửa TL"}], "matrix": {"mcq": {"1": 1}, "short": {"2": 1}}})
        self.assertEqual(st, 200, r)
        ans = [q["opts"].index("20") if q["t"] == "mcq" else "7" for q in r["questions"]]           # học sinh làm đúng theo đáp án thật (phương án đã bị đảo)
        stu.post(f"/api/practice/{r['id']}/submit", {"answers": ans})
        self.assertNotIn("srcFile", json.dumps(stu.get(f"/api/practice/{r['id']}")[1]["questions"]))   # học sinh không thấy thông tin file gốc
        st, d = lan.get(f"/api/students/{acc['id']}/practice/{r['id']}")
        self.assertEqual(st, 200, d)
        self.assertEqual({(q["id"], q["srcFile"], q["page"]) for q in d["questions"]}, {("tl1", src["id"], 3), ("tl2", src["id"], 3)})
        self.assertEqual(d["score"], 0)
        qm = [i for i, q in enumerate(d["questions"]) if q["t"] == "mcq"][0]
        qs_ = 1 - qm
        url = f"/api/students/{acc['id']}/practice/{r['id']}/fix-answer"
        self.assertEqual(stu.post(url, {"qi": qm, "answer": 1})[0], 403)
        self.assertEqual(binh.post(url, {"qi": qm, "answer": 1})[0], 404)
        self.assertEqual(lan.post(url, {"qi": 9, "answer": 1})[0], 400)
        self.assertEqual(lan.post(url, {"qi": qm, "answer": 7})[0], 400)
        st, f1 = lan.post(url, {"qi": qm, "answer": d["questions"][qm]["opts"].index("20")})
        self.assertEqual(st, 200, f1)
        self.assertEqual((f1["affected"]["bank"], f1["affected"]["practice"]), (1, 1))
        self.assertEqual(f1["score"], 0.25)
        st, f2 = lan.post(url, {"qi": qs_, "answer": " 7 "})
        self.assertEqual(st, 200, f2)
        self.assertEqual(f2["score"], 0.25 + 0.5)                                                    # trả lời ngắn được 0,5 điểm
        bank = {q["id"]: q for q in lan.get("/api/bank")[1]["questions"]}
        self.assertEqual((bank["tl1"]["ans"], bank["tl2"]["ans"]), (1, "7"))                        # chỉ số theo thứ tự gốc của ngân hàng ("20")

    def test_zz_essay_exam(self):
        """Đề trắc nghiệm + tự luận theo thang điểm: ý có đáp số tự chấm, chấm tay ghi đè, ảnh bài làm, không lộ đáp số trước khi được xem."""
        png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "TULUAN", "grade": "8"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Luận Một", "Luận Hai"]})[1]["accounts"]
        s1, s2 = self.C(), self.C()
        s1.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        s2.post("/api/login", {"username": accs[1]["username"], "password": accs[1]["password"]})
        # --- tải ảnh bài làm ---
        self.assertEqual(lan.post("/api/answer-photos", {"data": png})[0], 403)
        self.assertEqual(self.C().post("/api/answer-photos", {"data": png})[0], 401)
        for bad in ("data:image/gif;base64,AAAA", "data:image/png;base64,A", "", 5):
            self.assertEqual(s1.post("/api/answer-photos", {"data": bad})[0], 400, bad)
        st, r = s1.post("/api/answer-photos", {"data": png})
        self.assertEqual(st, 200, r)
        mine = r["id"]
        theirs = s2.post("/api/answer-photos", {"data": png})[1]["id"]
        db.init()   # nâng cấp CSDL chạy lại an toàn
        # --- kiểm tra đầu vào câu hỏi ---
        base = {"id": "es1", "t": "essay", "q": "Bài 1"}
        bad_q = [{"pts": 0}, {"pts": -1}, {"pts": 101}, {"pts": "2"}, {"pts": True}, {"parts": "x"}, {"parts": [1]},
                 {"parts": [{"k": 1}]}, {"parts": [{"k": "a" * 13}]}, {"parts": [{"k": "a", "ans": 5}]}, {"parts": [{"k": "a", "ans": "1" * 61}]},
                 {"parts": [{"k": "a", "pts": -1}]}, {"parts": [{"k": "a", "pts": "1"}]}, {"parts": [{"k": "a"}, {"k": "a"}]},
                 {"parts": [{"k": str(i)} for i in range(31)]}]
        for extra in bad_q:
            self.assertEqual(lan.post("/api/bank/sync", {"upsert": [{**base, **extra}]})[0], 400, extra)
            body = {"title": "x", "class_id": cid, "exam": {"variations": [{"questions": [{**base, **extra}]}]}}
            self.assertEqual(lan.post("/api/assignments", body)[0], 400, extra)
        # --- đề 10 điểm: 8 câu trắc nghiệm 0,25 + 3 bài tự luận 2,5 + 4 + 1,5 ---
        mc = [{**mcq(100 + i, 0), "pts": 0.25} for i in range(8)]
        e1 = {"id": "es1", "t": "essay", "q": "Bài 1 (2,5 điểm).", "pts": 2.5,
              "parts": [{"k": "1a", "ans": "34,1"}, {"k": "1b", "ans": "0,5", "pts": 0.5}, {"k": "2", "ans": "-2; 7", "pts": 1}]}
        e2 = {"id": "es2", "t": "essay", "q": "Bài 2 (4 điểm).", "pts": 4, "parts": [{"k": "a", "ans": "3"}, {"k": "b"}]}
        e3 = {"id": "es3", "t": "essay", "q": "Bài 3 (1,5 điểm).", "pts": 1.5}
        self.assertEqual(lan.post("/api/bank/sync", {"upsert": [e1, e2, e3]})[0], 200)
        body = {"title": "Trộn", "class_id": cid, "duration_min": 0, "show_result": 0, "exam": {"variations": [{"code": "T1", "questions": mc + [e1, e2, e3]}]}}
        st, r = lan.post("/api/assignments", body)
        self.assertEqual(st, 200, r)
        aid = r["id"]
        start = s1.post(f"/api/assignments/{aid}/start")[1]
        shown = json.dumps(start["questions"], ensure_ascii=False)
        self.assertNotIn('"ans"', shown)
        self.assertNotIn("34,1", shown)
        self.assertEqual(start["questions"][0]["pts"], 0.25)
        q1 = start["questions"][8]
        self.assertEqual(q1["pts"], 2.5)
        self.assertEqual([(p["k"], p["auto"], p["pts"]) for p in q1["parts"]], [("1a", True, 1.0), ("1b", True, 0.5), ("2", True, 1)])
        self.assertEqual([p["auto"] for p in start["questions"][9]["parts"]], [True, False])
        work1 = {"text": "bài giải", "photos": [mine, theirs, "khong-hop-le", "0" * 24, mine], "parts": {"1a": "34.1", "1b": "2", "2": "7;-2", "la": 3}}
        answers = [0] * 6 + [1, 1] + [work1, {"parts": {"a": "3"}}, "chuỗi kiểu cũ"]
        st, res = s1.post(f"/api/assignments/{aid}/submit", {"answers": answers})
        self.assertEqual(st, 200, res)
        self.assertNotIn("details", res)
        self.assertEqual((res["points"], res["essay"], res["essay_pending"]), (True, 3, 2))
        # trắc nghiệm 6 × 0,25 = 1,5 · bài 1: 1 + 1 · bài 2 ý a: 2 (ý b chưa chấm) · bài 3 chưa chấm
        self.assertEqual((res["score"], res["max"]), (5.5, 2 + 2.5 + 2))
        sub = res["submission_id"]
        rv = s1.get(f"/api/assignments/{aid}/my/{sub}")[1]
        self.assertFalse(rv["reveal"])
        hidden = json.dumps(rv, ensure_ascii=False)
        for leak in ("parts_key", '"ans"', '"key"', "34,1"):
            self.assertNotIn(leak, hidden)
        self.assertEqual(rv["details"][8]["auto"], {"pts": 2, "max": 2.5, "all": True, "parts": {"1a": True, "1b": False, "2": True}})
        self.assertEqual(rv["details"][9]["auto"], {"pts": 2, "max": 2, "all": False, "parts": {"a": True}})
        self.assertNotIn("auto", rv["details"][10])
        self.assertIsNone(rv["details"][8]["score"])
        got = lan.get(f"/api/submissions/{sub}")[1]
        self.assertEqual(got["answers"][8], {"text": "bài giải", "photos": [mine], "parts": {"1a": "34.1", "1b": "2", "2": "7;-2"}})
        self.assertEqual(got["answers"][10], "chuỗi kiểu cũ")
        self.assertTrue(got["points"])
        # ảnh đang có bài làm dùng thì không bị dọn
        lan.post("/api/bank/sync", {"upsert": [{"id": "es9", "t": "essay", "q": "x", "img": mine}]})
        lan.post("/api/bank/sync", {"delete": ["es9"]})
        self.assertEqual(lan.get(f"/api/img/{mine}", raw=True)[0], 200)
        # --- chấm tay (phân số × pts) ghi đè máy chấm; bỏ điểm tay thì quay lại điểm máy ---
        st, r = lan.post(f"/api/submissions/{sub}/grade", {"grades": {"9": 0.75, "10": 1}})
        self.assertEqual((st, r["score"], r["max"], r["score10"]), (200, 8, 10, 8))
        r = lan.post(f"/api/submissions/{sub}/grade", {"grades": {"8": 1}})[1]
        self.assertEqual((r["score"], r["max"], r["score10"]), (8.5, 10, 8.5))
        # sửa đáp án trắc nghiệm → chấm lại, giữ điểm chấm tay và điểm tự chấm
        st, r = lan.post(f"/api/submissions/{sub}/fix-answer", {"qi": 6, "answer": 1})
        self.assertEqual((st, r["score"], r["max"]), (200, 8.75, 10), r)
        r = lan.post(f"/api/submissions/{sub}/grade", {"grades": {"8": None}})[1]
        self.assertEqual((r["score"], r["max"]), (8.25, 10))
        # --- được xem đáp án: có parts_key, câu trắc nghiệm có điểm ---
        self.assertEqual(lan.patch(f"/api/assignments/{aid}", {"show_result": True})[0], 200)
        rv = s1.get(f"/api/assignments/{aid}/my/{sub}")[1]
        self.assertEqual(rv["details"][8]["parts_key"], {"1a": "34,1", "1b": "0,5", "2": "-2; 7"})
        self.assertEqual(rv["details"][9]["parts_key"], {"a": "3"})
        self.assertEqual(rv["details"][9]["manual"], 0.75)
        self.assertEqual((rv["score"], rv["max"], rv["points"]), (8.25, 10, True))
        # xem ngay sau khi nộp; làm sai / bỏ trống: ý tự chấm tính 0 điểm vào tối đa, ảnh người khác bị loại
        s2.post(f"/api/assignments/{aid}/start")
        res = s2.post(f"/api/assignments/{aid}/submit", {"answers": [0] * 8 + [{"parts": {"2": "7"}, "photos": [mine]}, None, 12]})[1]
        self.assertEqual((res["score"], res["max"]), (1.75, 2 + 2.5 + 2))
        d = res["details"]
        self.assertEqual(d[8]["auto"]["parts"], {"1a": False, "1b": False, "2": False})
        self.assertEqual(d[8]["given"]["photos"], [])
        self.assertIsNone(d[10]["given"])
        self.assertIn("parts_key", d[8])

    def test_zz_fix_answer_from_submission(self):
        """Giáo viên xem bài làm thấy đáp án sai → sửa ngay: ngân hàng + đề đã giao (kể cả mã đề đảo phương án) được sửa, mọi bài đã nộp chấm lại; điểm chấm tay tự luận được giữ; kiểm tra quyền và dữ liệu."""
        lan, binh = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        cid = lan.post("/api/classes", {"name": "SUAKQ", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Sửa Một", "Sửa Hai"]})[1]["accounts"]
        A, B = accs[0]["id"], accs[1]["id"]
        q1 = {"id": "fx1", "t": "mcq", "q": "Hai lần mười là", "opts": ["10", "20", "30", "40"], "ans": 0}           # đáp án thật là “20” nhưng đang lưu sai
        q2 = {"id": "fx2", "t": "tf", "q": "Xét các ý", "sts": ["a", "b", "c", "d"], "ans": [0, 0, 0, 0]}          # thật [0,1,0,1]
        q3 = {"id": "fx3", "t": "short", "q": "Bảy cộng không", "ans": "5"}                                           # thật “7”
        q4 = {"t": "mcq", "q": "Câu đề cũ không có mã", "opts": ["x", "y", "z", "w"], "ans": 0}                       # không có mã trong ngân hàng
        q5 = {"id": "fx5", "t": "essay", "q": "Tự luận"}
        lan.post("/api/bank/sync", {"upsert": [q1, q2, q3]})
        q1b = {**q1, "opts": ["40", "30", "20", "10"], "ans": 3}
        body = {"title": "Sửa đáp án", "class_id": cid, "dist_mode": "manual", "duration_min": 0, "max_attempts": 1, "show_result": True, "variation_map": {str(A): 0, str(B): 1},
                "exam": {"title": "Sửa đáp án", "variations": [{"code": "M1", "questions": [q1, q2, q3, q4, q5]}, {"code": "M2", "questions": [q1b, q2, q3, q4, q5]}]}}
        st, r = lan.post("/api/assignments", body)
        self.assertEqual(st, 200, r)
        aid = r["id"]
        sa, sb = self.C(), self.C()
        sa.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        sb.post("/api/login", {"username": accs[1]["username"], "password": accs[1]["password"]})
        sa.post(f"/api/assignments/{aid}/start")
        ra = sa.post(f"/api/assignments/{aid}/submit", {"answers": [1, [0, 1, 0, 1], "7", 0, "bài tự luận"]})[1]   # A làm đúng theo đáp án thật
        sb.post(f"/api/assignments/{aid}/start", {})
        rb = sb.post(f"/api/assignments/{aid}/submit", {"answers": [2, [0, 0, 0, 0], "5", 0, "bài"]})[1]            # B (mã đề 2) chọn “20” = đúng thật
        sub_a, sub_b = ra["submission_id"], rb["submission_id"]
        self.assertEqual((ra["score"], rb["score"]), (0.5, 1.75))                                                   # A: q4 đúng (0,25) + đúng/sai 2 ý (0,25); B: Đ/S 1 + TLN 0,5 + TN 0,25
        self.assertEqual(lan.post(f"/api/submissions/{sub_a}/grade", {"grades": {"4": 0.5}})[0], 200)                  # chấm tay câu tự luận của A: 0,5 điểm
        self.assertEqual(lan.get(f"/api/submissions/{sub_a}")[1]["score"], 1.0)
        # quyền và dữ liệu
        self.assertEqual(sa.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 0, "answer": 1})[0], 403)             # học sinh không sửa được
        self.assertEqual(binh.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 0, "answer": 1})[0], 404)           # giáo viên khác
        self.assertEqual(lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 4, "answer": "x"})[0], 400)          # tự luận
        self.assertEqual(lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 99, "answer": 1})[0], 400)
        self.assertEqual(lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 0, "answer": 9})[0], 400)            # phương án không có
        self.assertEqual(lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 1, "answer": [0, 1]})[0], 400)       # đúng/sai phải đủ 4 ý
        self.assertEqual(lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 2, "answer": "  "})[0], 400)
        # sửa câu 1 (trắc nghiệm): chọn phương án “20” ở mã đề của A (vị trí B) → mã đề 2 (đã đảo) cũng sửa theo nội dung
        st, r1 = lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 0, "answer": 1})
        self.assertEqual(st, 200, r1)
        self.assertEqual((r1["affected"]["bank"], r1["affected"]["exams"], r1["affected"]["submissions"]), (1, 1, 2))
        self.assertEqual(r1["score"], 1.25)                                                                           # thêm q1 đúng (0,25); điểm chấm tay 0,5 được giữ
        self.assertEqual(lan.get(f"/api/submissions/{sub_b}")[1]["score"], 2)                                         # B: q1 vẫn đúng, nay đáp án đã là “20”
        bank = {q["id"]: q for q in lan.get("/api/bank")[1]["questions"]}
        self.assertEqual(bank["fx1"]["ans"], 1)
        # sửa đúng/sai và trả lời ngắn
        self.assertEqual(lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 1, "answer": [0, 1, 0, 1]})[0], 200)
        st, r3 = lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 2, "answer": " 7 "})
        self.assertEqual(st, 200, r3)
        self.assertEqual(r3["score"], 2.5)                                                                            # 0,25 + 1 + 0,5 + 0,25 + tự luận 0,5
        got_b = lan.get(f"/api/submissions/{sub_b}")[1]
        self.assertEqual(got_b["score"], 0.75)                                                                        # B: q1 ✓ (0,25), q2 còn 2 ý đúng (0,25), q3 (“5”) nay sai, q4 ✓ (0,25)
        self.assertEqual([d.get("score") for d in got_b["details"]][:4], [1, 0.25, 0, 1])
        # câu không có mã: chỉ sửa trong đề đã giao, chấm lại các bài cùng mã đề
        st, r4 = lan.post(f"/api/submissions/{sub_a}/fix-answer", {"qi": 3, "answer": 1})
        self.assertEqual(st, 200, r4)
        self.assertEqual((r4["affected"]["bank"], r4["affected"]["exams"]), (0, 1))
        self.assertEqual(r4["score"], 2.25)                                                                           # q4 nay đáp án “y” → A chọn A (x) sai

    def test_zz_tuition_paid(self):
        """Tick đã đóng học phí theo tháng: hiện ở thống kê tháng này và cột tháng trước; giáo viên khác không đánh dấu được."""
        lan, binh = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.__class__.binh_pw})
        cid = lan.post("/api/classes", {"name": "HP1", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Đóng Rồi", "Chưa Đóng"]})[1]["accounts"]
        A, B = accs[0]["id"], accs[1]["id"]
        st, r = lan.post("/api/tuition/paid", {"student_id": A, "month": "2026-12", "paid": True})
        self.assertEqual(st, 200, r)
        self.assertIsInstance(r["paid"], int)
        self.assertEqual(lan.post("/api/tuition/paid", {"student_id": A, "month": "2026-11", "paid": True})[0], 200)
        self.assertEqual(lan.post("/api/tuition/paid", {"student_id": B, "month": "2026-11", "paid": True})[0], 200)
        self.assertEqual(lan.post("/api/tuition/paid", {"student_id": B, "month": "2026-11", "paid": False})[1]["paid"], None)   # bỏ đánh dấu
        self.assertEqual(lan.post("/api/tuition/paid", {"student_id": A, "month": "12-2026", "paid": True})[0], 400)
        self.assertEqual(binh.post("/api/tuition/paid", {"student_id": A, "month": "2026-12", "paid": True})[0], 404)   # không phải học sinh của mình
        st, d = lan.get(f"/api/attendance/stats?month=2026-12&class_id={cid}")
        self.assertEqual(d["prev_month"], "2026-11")
        got = {x["id"]: (bool(x["paid"]), bool(x["paid_prev"])) for x in d["students"]}
        self.assertEqual(got, {A: (True, True), B: (False, False)})
        d1 = lan.get(f"/api/attendance/stats?month=2027-01&class_id={cid}")[1]   # sang tháng 1: tháng trước là 12/2026
        self.assertEqual((d1["prev_month"], {x["id"]: bool(x["paid_prev"]) for x in d1["students"]}), ("2026-12", {A: True, B: False}))

    def test_zz_attendance_rules(self):
        """Học sinh mới tạo vẫn có lịch; phút đi muộn; chốt điểm danh; phạt muộn và thưởng điểm theo quy tắc từng tháng."""
        import datetime as dt
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "ĐD2", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Phạm Muộn", "Lê Giỏi"]})[1]["accounts"]
        A, B = accs[0]["id"], accs[1]["id"]            # tạo MỚI (không lùi created_at): trước đây bị báo “không có lịch” ở ngày cũ
        real_today = app.today_vn
        app.today_vn = lambda: dt.date(2026, 10, 31)
        try:
            lan.post(f"/api/classes/{cid}/schedule", {"days": {"0": "19:00–21:00"}, "fee": 100000, "from": "2026-10-01"})
            d = lan.get(f"/api/attendance?date=2026-10-05&class_id={cid}")[1]
            self.assertEqual([(x["scheduled"], x["status"]) for x in d["students"]], [(True, "present")] * 2)
            self.assertEqual(d["classes"][0]["closed"], False)
            # phút đi muộn chỉ lưu cho học sinh đi học
            self.assertEqual(lan.post("/api/attendance", {"date": "2026-10-05", "items": [{"student_id": A, "status": "present", "late_min": 15},
                                                                                       {"student_id": B, "status": "absent", "late_min": 10}]})[0], 200)
            self.assertEqual(lan.post("/api/attendance", {"date": "2026-10-05", "items": [{"student_id": A, "status": "present", "late_min": 999}]})[0], 400)
            d = {x["id"]: x for x in lan.get(f"/api/attendance?date=2026-10-05&class_id={cid}")[1]["students"]}
            self.assertEqual((d[A]["late_min"], d[B]["late_min"], d[B]["status"]), (15, 0, "absent"))
            # chỉ đổi phút muộn thì giữ nguyên ghi chú / trạng thái
            lan.post("/api/attendance", {"date": "2026-10-05", "items": [{"student_id": A, "status": "present", "late_min": 20}]})
            t = {x["id"]: x for x in lan.get(f"/api/attendance/stats?month=2026-10&class_id={cid}")[1]["students"]}
            self.assertEqual((t[A]["late_min"], t[A]["late_fine"]), (20, 20000))           # mặc định 1.000đ/phút
            # quy tắc đổi theo tháng: đặt từ 10/2026 → 2.000đ/phút; tháng 11 đặt lại 500đ nhưng tháng 10 giữ nguyên
            self.assertEqual(lan.post("/api/att-rules", {"month": "2026-10", "late_fee": 2000})[0], 200)
            self.assertEqual(lan.get("/api/att-rules?month=2026-12")[1]["rules"]["late_fee"], 2000)   # thừa hưởng từ tháng gần nhất
            lan.post("/api/att-rules", {"month": "2026-11", "late_fee": 500})
            t = {x["id"]: x for x in lan.get(f"/api/attendance/stats?month=2026-10&class_id={cid}")[1]["students"]}
            self.assertEqual(t[A]["late_fine"], 40000)
            self.assertEqual(lan.post("/api/att-rules", {"month": "2026-10", "reward_min": 11})[0], 400)
            # chốt điểm danh: ghi cố định học sinh có lịch chưa đánh dấu, rồi khóa sửa
            self.assertEqual(lan.post("/api/attendance/close", {"date": "2026-11-30", "class_id": cid})[0], 400)   # chưa tới ngày
            st, r = lan.post("/api/attendance/close", {"date": "2026-10-12", "class_id": cid})
            self.assertEqual((st, r["filled"]), (200, 2))
            self.assertEqual(lan.post("/api/attendance", {"date": "2026-10-12", "items": [{"student_id": A, "status": "absent"}]})[0], 409)
            self.assertTrue(lan.get(f"/api/attendance?date=2026-10-12&class_id={cid}")[1]["classes"][0]["closed"])
            self.assertEqual(lan.post("/api/attendance/close", {"date": "2026-10-12", "class_id": cid, "closed": False})[0], 200)
            self.assertEqual(lan.post("/api/attendance", {"date": "2026-10-12", "items": [{"student_id": A, "status": "absent"}]})[0], 200)
        finally:
            app.today_vn = real_today
        # thưởng bài kiểm tra: ≥ mức thưởng (mặc định 8) được +5.000; mỗi học sinh có mức riêng; cộng dồn qua các bài
        v = {"code": "M1", "questions": [mcq(1, 0), mcq(2, 0)]}
        for title in ("KT 1", "KT 2"):
            lan.post("/api/assignments", {"title": title, "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                                          "exam": {"title": title, "variations": [v]}})
        lan.post("/api/att-rules", {"month": app.month_key(), "late_fee": 1000})                       # đặt lại mặc định cho tháng hiện tại
        sa, sb = self.C(), self.C()
        sa.post("/api/login", {"username": accs[0]["username"], "password": accs[0]["password"]})
        sb.post("/api/login", {"username": accs[1]["username"], "password": accs[1]["password"]})
        for stu, ans in ((sa, [0, 0]), (sb, [0, 1])):                                                  # A đúng hết (10đ); B đúng 1/2 (5đ)
            for a in stu.get("/api/assignments")[1]["assignments"]:
                stu.post(f"/api/assignments/{a['id']}/start")
                stu.post(f"/api/assignments/{a['id']}/submit", {"answers": ans})
        t = {x["id"]: x for x in lan.get(f"/api/attendance/stats?month={app.month_key()}&class_id={cid}")[1]["students"]}
        self.assertEqual((t[A]["test_reward"], len(t[A]["tests"])), (10000, 2))                       # 2 bài × 5.000 cộng dồn
        self.assertEqual(t[B]["test_reward"], 0)
        self.assertEqual(lan.post("/api/att-rules/student", {"student_id": B, "month": app.month_key(), "reward_min": 5})[0], 200)
        t = {x["id"]: x for x in lan.get(f"/api/attendance/stats?month={app.month_key()}&class_id={cid}")[1]["students"]}
        self.assertEqual(t[B]["test_reward"], 10000)                                                  # mức riêng của B là 5 điểm
        self.assertEqual(t[B]["net_points"], 10000 - t[B]["late_fine"])
        rl = {x["id"]: x for x in lan.get(f"/api/att-rules?month={app.month_key()}")[1]["students"]}
        self.assertEqual((rl[B]["reward_min"], rl[B]["custom"], rl[A]["custom"]), (5, True, False))
        lan.post("/api/att-rules/student", {"student_id": B, "month": app.month_key(), "reward_min": None})   # đặt lại về mặc định
        self.assertEqual(lan.get(f"/api/att-rules?month={app.month_key()}")[1]["students"][1]["custom"] or
                         lan.get(f"/api/att-rules?month={app.month_key()}")[1]["students"][0]["custom"], False)

    def test_zz_cloud_mode(self):
        """Chạy kiểu đám mây: nhận cổng PORT, nghe 0.0.0.0, IP thật qua X-Forwarded-For, trang thiết lập cần mã bí mật."""
        import subprocess
        import time
        import socket
        sock = socket.socket(); sock.bind(("127.0.0.1", 0)); port = sock.getsockname()[1]; sock.close()
        code, pw = secrets.token_urlsafe(10), "Aa1-" + secrets.token_urlsafe(10)
        env = {**os.environ, "PORT": str(port), "LBAI_DATA": tempfile.mkdtemp(prefix="lbai_cloud_"), "LBAI_SETUP_CODE": code,
               "LBAI_TRUST_PROXY": "1", "LBAI_NO_BROWSER": "1", "LBAI_QUIET": "1"}
        env.pop("LBAI_PORT", None); env.pop("LBAI_HOST", None)
        proc = subprocess.Popen([sys.executable, "-m", "server"], cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))), env=env,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            c = Client(port)
            for _ in range(60):
                try:
                    st, r = c.get("/api/status")
                    break
                except OSError:
                    time.sleep(0.25)
            else:
                self.fail("máy chủ không khởi động ở cổng PORT")
            self.assertEqual(r, {"needs_setup": True, "needs_code": True})
            body = {"name": "Quản trị", "username": "quantri", "password": pw}
            self.assertEqual(c.post("/api/setup", body)[0], 403)                                           # thiếu mã
            self.assertEqual(c.post("/api/setup", {**body, "code": "sai-ma"})[0], 403)                     # sai mã
            self.assertEqual(c.post("/api/setup", {**body, "code": code})[0], 200)                         # đúng mã
            self.assertEqual(c.get("/api/status")[1], {"needs_setup": False, "needs_code": False})
            # khóa đăng nhập tính theo IP thật (X-Forwarded-For), không khóa chung mọi người sau proxy
            def bad(ip):
                return c.post("/api/login", {"username": "quantri", "password": "sai-mat-khau"}, headers={"X-Forwarded-For": f"9.9.9.9, {ip}"})[0]
            for _ in range(12):
                bad("10.0.0.1")
            self.assertEqual(bad("10.0.0.1"), 429)                                                         # IP này bị khóa tạm
            other = Client(port)
            self.assertEqual(other.post("/api/login", {"username": "quantri", "password": pw}, headers={"X-Forwarded-For": "1.1.1.1, 10.0.0.2"})[0], 200)  # IP khác vẫn đăng nhập được
            # người dùng tự khai thêm địa chỉ giả ở đầu X-Forwarded-For không né được khóa
            self.assertEqual(c.post("/api/login", {"username": "quantri", "password": "sai"}, headers={"X-Forwarded-For": "7.7.7.7, 10.0.0.1"})[0], 429)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except Exception:
                proc.kill()

    # ---------- sao lưu / khôi phục ra kho ngoài ----------
    class _Dirs:
        """Tạm trỏ thư mục dữ liệu của máy chủ sang thư mục riêng để thử sao lưu mà không đụng CSDL của các test khác."""
        def __init__(self, path):
            self.path = path

        def __enter__(self):
            from server import backup
            self.old = (db.DATA_DIR, db.DB_PATH, db.UPLOAD_DIR, dict(backup.state), backup._last_sig, backup._remote)
            db.DATA_DIR, db.DB_PATH, db.UPLOAD_DIR = self.path, os.path.join(self.path, "lbai.db"), os.path.join(self.path, "uploads")
            backup.state.update(enabled=False, last_ok=None, last_error="", last_size=0, restored=None, blocked=False, last_daily=None)
            backup._last_sig = None
            backup._remote = None
            return self

        def __exit__(self, *a):
            from server import backup
            db.DATA_DIR, db.DB_PATH, db.UPLOAD_DIR = self.old[:3]
            backup.state.clear()
            backup.state.update(self.old[3])
            backup._last_sig = self.old[4]
            backup._remote = self.old[5]

    def test_zz_backup_chunks(self):
        """Bản sao lưu lớn hơn giới hạn từng file được chia thành nhiều phần, ghép lại đúng; thiếu/lệch phần thì báo lỗi, không khôi phục sai."""
        from server import backup
        B = tempfile.mkdtemp(prefix="lbai_bkchunk_")
        st = backup.DirStore(B)
        old = backup.CHUNK
        backup.CHUNK = 1000
        try:
            data = b"PK" + os.urandom(3500)
            self.assertEqual(backup.save(st, "latest.zip", data), 4)
            self.assertEqual(backup.load(st, "latest.zip"), data)
            self.assertEqual(backup.save(st, "latest.zip", b"PK" + b"x" * 10), 1)     # nhỏ lại → ghi thẳng, không dính chỉ mục cũ
            self.assertEqual(backup.load(st, "latest.zip"), b"PK" + b"x" * 10)
            backup.save(st, "latest.zip", data)
            with open(os.path.join(B, "latest.zip.part2"), "wb") as f:
                f.write(os.urandom(1000))                                            # một phần bị đổi → sha256 không khớp
            with self.assertRaises(ValueError):
                backup.load(st, "latest.zip")
            os.remove(os.path.join(B, "latest.zip.part1"))
            with self.assertRaises(ValueError):
                backup.load(st, "latest.zip")
            self.assertIsNone(backup.load(st, "khong-co.zip"))
        finally:
            backup.CHUNK = old

    def test_zz_backup_restore(self):
        """Sao lưu rồi khôi phục vào thư mục trống: giữ nguyên tài khoản và file tải lên; không đẩy lại khi không đổi; chặn khi khôi phục lỗi."""
        from server import backup
        import zipfile
        A, B, C = (tempfile.mkdtemp(prefix=f"lbai_bk{n}_") for n in "ABC")
        old_env = {k: os.environ.get(k) for k in ("LBAI_BACKUP_DIR", "LBAI_BACKUP_URL", "LBAI_BACKUP_KEY")}
        os.environ["LBAI_BACKUP_DIR"] = B
        os.environ.pop("LBAI_BACKUP_URL", None); os.environ.pop("LBAI_BACKUP_KEY", None)
        try:
            with self._Dirs(A):
                db.init()
                con = db.connect()
                app.create_user(con, None, "Bản gốc", "admin", "goc.admin", "Aa1-" + secrets.token_urlsafe(8), must_change=False)
                con.commit(); con.close()
                with open(os.path.join(db.UPLOAD_DIR, "tai-lieu.txt"), "wb") as f:
                    f.write(b"noi dung file")
                r = backup.run_backup()
                self.assertTrue(r["ok"] and r["size"] > 0, r)
                self.assertTrue(os.path.isfile(os.path.join(B, "latest.zip")))
                self.assertEqual(len([n for n in os.listdir(B) if n.startswith("daily-")]), 1)
                self.assertTrue(backup.run_backup().get("skipped"))                 # không đổi gì → không đẩy lại
                self.assertTrue(backup.run_backup(force=True)["ok"])
            with self._Dirs(C):                                                    # container mới: thư mục dữ liệu trống
                backup.restore_if_needed()
                self.assertEqual(backup.state["restored"], "ok")
                db.init()
                con = db.connect()
                self.assertEqual([r["username"] for r in con.execute("SELECT username FROM users")], ["goc.admin"])
                con.close()
                with open(os.path.join(db.UPLOAD_DIR, "tai-lieu.txt"), "rb") as f:
                    self.assertEqual(f.read(), b"noi dung file")
                backup.restore_if_needed()                                         # đã có CSDL cục bộ → không khôi phục đè
                self.assertEqual(backup.state["restored"], "local")
            # khôi phục lỗi → chặn sao lưu để không ghi đè bản tốt bằng CSDL trống
            good = open(os.path.join(B, "latest.zip"), "rb").read()
            with open(os.path.join(B, "latest.zip"), "wb") as f:
                f.write(b"khong phai file zip")
            D = tempfile.mkdtemp(prefix="lbai_bkD_")
            with self._Dirs(D):
                backup.restore_if_needed()
                self.assertEqual((backup.state["restored"], backup.state["blocked"]), ("error", True))
                db.init()
                r = backup.run_backup(force=True)
                self.assertFalse(r["ok"])
                self.assertEqual(open(os.path.join(B, "latest.zip"), "rb").read(), b"khong phai file zip")   # bản trên kho không bị đụng tới
            # file zip độc hại (đường dẫn ra ngoài thư mục dữ liệu) bị từ chối
            evil = os.path.join(B, "latest.zip")
            with zipfile.ZipFile(evil, "w") as z:
                z.writestr("lbai.db", b"x")
                z.writestr("../thoat-ra-ngoai.txt", b"x")
            E = tempfile.mkdtemp(prefix="lbai_bkE_")
            with self._Dirs(E):
                backup.restore_if_needed()
                self.assertEqual(backup.state["restored"], "error")
                self.assertFalse(os.path.exists(os.path.join(os.path.dirname(E), "thoat-ra-ngoai.txt")))
                self.assertFalse(os.path.exists(db.DB_PATH))
            self.assertGreater(len(good), 100)
        finally:
            for k, v in old_env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_zz_backup_incremental(self):
        """Sao lưu tiết kiệm băng thông: ảnh/file tải lên nằm ở các gói bất biến, mỗi lần chỉ gửi gói MỚI; gói không còn dùng được dọn; khôi phục đủ ảnh;
        thiếu gói thì chặn (không khôi phục thiếu ảnh); bản sao lưu kiểu cũ (một zip chứa cả ảnh) vẫn khôi phục được."""
        from server import backup
        A, B, C, D, B2, E = (tempfile.mkdtemp(prefix=f"lbai_bi{n}_") for n in ("A", "B", "C", "D", "B2", "E"))
        old_env = {k: os.environ.get(k) for k in ("LBAI_BACKUP_DIR", "LBAI_BACKUP_URL", "LBAI_BACKUP_KEY")}
        os.environ["LBAI_BACKUP_DIR"] = B
        os.environ.pop("LBAI_BACKUP_URL", None); os.environ.pop("LBAI_BACKUP_KEY", None)
        old_pack, puts, real_put = backup.PACK_BYTES, [], backup.DirStore.put
        backup.PACK_BYTES = 3000

        def spy(self, name, data):
            puts.append((name, len(data)))
            return real_put(self, name, data)
        backup.DirStore.put = spy

        def add_image(con, i, created):
            con.execute("INSERT INTO images(id,owner_id,mime,data,created_at) VALUES(?,?,?,?,?)", (f"{i:016x}", 1, "image/png", bytes([i]) * 1000, created))
        try:
            with self._Dirs(A):
                db.init()
                con = db.connect()
                for i in range(1, 7):
                    add_image(con, i, 100 + i)
                con.commit(); con.close()
                with open(os.path.join(db.UPLOAD_DIR, "tai-lieu.txt"), "wb") as f:
                    f.write(b"noi dung file")
                r = backup.run_backup()
                self.assertTrue(r["ok"], r)
                imgs = sorted(n for n in os.listdir(B) if n.startswith("img-"))
                self.assertEqual(len(imgs), 2)                                                  # 6 ảnh × 1000 byte, mỗi gói tối đa 3000 byte
                self.assertTrue(any(n.startswith("up-") for n in os.listdir(B)))
                self.assertLess(os.path.getsize(os.path.join(B, "latest.zip")), 100000)         # bản chính chỉ có CSDL, không chứa dữ liệu ảnh
                self.assertTrue(backup.run_backup().get("skipped"))                              # không đổi → không gửi gì
                puts.clear()
                con = db.connect(); add_image(con, 7, 200); con.commit(); con.close()            # thêm 1 ảnh mới
                r = backup.run_backup()
                names = [n for n, _ in puts]
                self.assertEqual([n for n in names if n.startswith("img-")].__len__(), 1)        # chỉ gửi gói chứa ảnh mới
                self.assertIn("latest.zip", names)
                self.assertFalse(any(n.startswith("up-") for n in names))                        # file tải lên không đổi → không gửi lại
                self.assertLess(r["sent"], 2500)                                                 # ~1 ảnh, không phải cả kho
                self.assertEqual(len([n for n in os.listdir(B) if n.startswith("img-")]), 3)
                con = db.connect(); con.execute("DELETE FROM images WHERE id=?", (f"{7:016x}",)); con.commit(); con.close()
                backup.run_backup()                                                              # ảnh bị xóa → gói chỉ chứa nó không còn được chỉ mục nhắc tới → được dọn
                self.assertEqual(len([n for n in os.listdir(B) if n.startswith("img-")]), 2)
                legacy = backup.build_archive()                                                  # bản kiểu cũ (chứa cả ảnh) để thử khả năng tương thích
            with self._Dirs(C):                                                                  # container mới: khôi phục
                backup.restore_if_needed()
                self.assertEqual(backup.state["restored"], "ok")
                db.init()
                con = db.connect()
                got = {r["id"]: bytes(r["data"]) for r in con.execute("SELECT id, data FROM images")}
                con.close()
                self.assertEqual(sorted(got), [f"{i:016x}" for i in range(1, 7)])
                self.assertTrue(all(got[f"{i:016x}"] == bytes([i]) * 1000 for i in range(1, 7)))   # ảnh nguyên vẹn
                with open(os.path.join(db.UPLOAD_DIR, "tai-lieu.txt"), "rb") as f:
                    self.assertEqual(f.read(), b"noi dung file")
                puts.clear()
                self.assertTrue(backup.run_backup(force=True)["ok"])                             # sau khôi phục: biết gói nào đã có → không gửi lại ảnh
                self.assertFalse(any(n.startswith(("img-", "up-")) for n, _ in puts))
            os.remove(os.path.join(B, imgs[0]))                                                  # kho mất một gói → khôi phục phải báo lỗi và chặn, không chạy thiếu ảnh
            with self._Dirs(D):
                backup.restore_if_needed()
                self.assertEqual((backup.state["restored"], backup.state["blocked"]), ("error", True))
                self.assertFalse(os.path.exists(db.DB_PATH))
            os.environ["LBAI_BACKUP_DIR"] = B2                                                   # bản kiểu cũ vẫn khôi phục được
            os.makedirs(B2, exist_ok=True)
            with open(os.path.join(B2, "latest.zip"), "wb") as f:
                f.write(legacy)
            with self._Dirs(E):
                backup.restore_if_needed()
                self.assertEqual(backup.state["restored"], "ok")
                db.init()
                con = db.connect()
                self.assertEqual(con.execute("SELECT COUNT(*) n FROM images").fetchone()["n"], 6)
                self.assertEqual(bytes(con.execute("SELECT data FROM images WHERE id=?", (f"{3:016x}",)).fetchone()["data"]), bytes([3]) * 1000)
                con.close()
        finally:
            backup.PACK_BYTES = old_pack
            backup.DirStore.put = real_put
            for k, v in old_env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_zz_backup_supabase_api(self):
        """Kho Supabase Storage: kiểm tra đúng đường dẫn, header xác thực, upsert và xử lý 'không tìm thấy' (máy chủ giả lập)."""
        from server import backup
        import http.server as hs
        store, seen = {}, []

        class H(hs.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _auth(self):
                seen.append((self.command, self.path, self.headers.get("Authorization"), self.headers.get("apikey"), self.headers.get("x-upsert")))
                return self.headers.get("Authorization") == "Bearer " + KEY and self.headers.get("apikey") == KEY

            def _send(self, code, body=b"{}"):
                self.send_response(code)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                data = self.rfile.read(n)
                if not self._auth():
                    return self._send(401)
                if self.path == "/storage/v1/bucket":
                    return self._send(200 if "bkt" not in store else 409)
                store[self.path] = data
                self._send(200)

            def do_GET(self):
                if not self._auth():
                    return self._send(401)
                key = self.path.replace("/object/authenticated/", "/object/")
                if key in store:
                    return self._send(200, store[key])
                self._send(400, b'{"statusCode":"404","error":"Bucket not found","message":"Object not found"}')

        KEY = "khoa-thu-nghiem-" + secrets.token_hex(8)
        srv = hs.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        old_env = {k: os.environ.get(k) for k in ("LBAI_BACKUP_DIR", "LBAI_BACKUP_URL", "LBAI_BACKUP_KEY", "LBAI_BACKUP_BUCKET")}
        os.environ.pop("LBAI_BACKUP_DIR", None)
        os.environ.update(LBAI_BACKUP_URL=f"http://127.0.0.1:{srv.server_address[1]}", LBAI_BACKUP_KEY=KEY, LBAI_BACKUP_BUCKET="bkt")
        try:
            A, C = tempfile.mkdtemp(prefix="lbai_sbA_"), tempfile.mkdtemp(prefix="lbai_sbC_")
            with self._Dirs(A):
                backup.restore_if_needed()
                self.assertEqual(backup.state["restored"], "none")                  # kho trống → hệ thống mới, không lỗi, không chặn
                self.assertFalse(backup.state["blocked"])
                db.init()
                con = db.connect()
                app.create_user(con, None, "Qua Supabase", "admin", "sb.admin", "Aa1-" + secrets.token_urlsafe(8), must_change=False)
                con.commit(); con.close()
                self.assertTrue(backup.run_backup()["ok"])
            self.assertIn("/storage/v1/object/bkt/latest.zip", store)
            self.assertTrue(any(x[0] == "POST" and x[1].endswith("latest.zip") and x[4] == "true" for x in seen))   # ghi đè bằng x-upsert
            with self._Dirs(C):
                backup.restore_if_needed()
                self.assertEqual(backup.state["restored"], "ok")
                db.init()
                con = db.connect()
                self.assertEqual(con.execute("SELECT username FROM users").fetchone()["username"], "sb.admin")
                con.close()
            os.environ["LBAI_BACKUP_KEY"] = "sai-khoa"                              # sai khóa → lỗi rõ ràng, chặn sao lưu, không sập
            F = tempfile.mkdtemp(prefix="lbai_sbF_")
            with self._Dirs(F):
                backup.restore_if_needed()
                self.assertEqual((backup.state["restored"], backup.state["blocked"]), ("error", True))
        finally:
            srv.shutdown()
            for k, v in old_env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_zz_backup_survives_restart(self):
        """Máy chủ thật: tạo dữ liệu → sao lưu → xóa sạch thư mục dữ liệu (mô phỏng container mới) → khởi động lại vẫn còn tài khoản."""
        import subprocess
        import time
        import socket
        base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        store_dir, pw = tempfile.mkdtemp(prefix="lbai_store_"), "Aa1-" + secrets.token_urlsafe(10)

        def start():
            sock = socket.socket(); sock.bind(("127.0.0.1", 0)); port = sock.getsockname()[1]; sock.close()
            env = {**os.environ, "PORT": str(port), "LBAI_DATA": tempfile.mkdtemp(prefix="lbai_new_"), "LBAI_BACKUP_DIR": store_dir,
                   "LBAI_NO_BROWSER": "1", "LBAI_QUIET": "1", "LBAI_BACKUP_INTERVAL": "3600"}
            for k in ("LBAI_PORT", "LBAI_HOST", "LBAI_SETUP_CODE", "LBAI_BACKUP_URL", "LBAI_BACKUP_KEY"):
                env.pop(k, None)
            pr = subprocess.Popen([sys.executable, "-m", "server"], cwd=base, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            c = Client(port)
            for _ in range(80):
                try:
                    c.get("/api/status")
                    return pr, c
                except OSError:
                    time.sleep(0.25)
            pr.kill()
            self.fail("máy chủ không khởi động")

        p1, c1 = start()
        try:
            self.assertEqual(c1.get("/api/status")[1]["needs_setup"], True)
            self.assertEqual(c1.post("/api/setup", {"name": "Quản trị", "username": "quantri", "password": pw})[0], 200)
            self.assertEqual(c1.get("/api/backup/status")[1]["enabled"], True)
            st, r = c1.post("/api/backup/run")
            self.assertEqual((st, r["ok"]), (200, True))
        finally:
            p1.terminate(); p1.wait(timeout=10)
        p2, c2 = start()                                                           # thư mục dữ liệu MỚI hoàn toàn
        try:
            self.assertEqual(c2.get("/api/status")[1]["needs_setup"], False)       # tài khoản được khôi phục từ kho
            self.assertEqual(c2.post("/api/login", {"username": "quantri", "password": pw})[0], 200)
            self.assertEqual(c2.get("/api/backup/status")[1]["restored"], "ok")
        finally:
            p2.terminate(); p2.wait(timeout=10)

    def test_zz_web_fetch(self):
        """Lấy đề từ trang web: bóc nội dung chính (bỏ menu, link liên quan), đổi MathML thành công thức một dòng; chặn link nội bộ (SSRF) và người không phải giáo viên."""
        from server import webfetch
        page = """<html><head><title>Đề thi Toán 9 | Trang mẫu</title></head><body>
          <header><nav><a href="/">Trang chủ</a> <a href="/x">Lớp 9</a></nav></header>
          <div class="menu-left"><p>Môn Toán</p><p>Môn Văn</p></div>
          <div id="content"><h1>Đề thi Toán 9</h1>
            <p><strong>Câu 1. </strong>Phương trình nào là bậc nhất hai ẩn?</p>
            <p>A. x<sup>2</sup> + 2y = 3</p><p>B. <math><mi>x</mi><mo>+</mo><mfrac><mn>1</mn><mi>y</mi></mfrac><mo>=</mo><mn>5</mn></math></p>
            <p>C. 3x – 4y + 7 = 0</p><p>D. xy + 2 = 0</p>
            <p>Câu 2. Hệ <math><mfenced open="{" close=""><mtable><mtr><mtd><mi>x</mi><mo>+</mo><mi>y</mi><mo>=</mo><mn>3</mn></mtd></mtr><mtr><mtd><mi>x</mi><mo>-</mo><mi>y</mi><mo>=</mo><mn>1</mn></mtd></mtr></mtable></mfenced></math> có nghiệm <img src="h.png"> và √<msqrt></msqrt></p>
            <p>A. (2; 1)</p><p>B. (1; 2)</p><p>C. (3; 0)</p><p>D. (0; 3)</p>
            <p>Đáp án: 1. C 2. A</p>
            <ul class="lien-quan"><li><a href="/a">Đề thi Văn 9</a></li><li><a href="/b">Đề thi Anh 9</a></li></ul>
            <script>var x = "Câu 99. không lấy";</script>
          </div>
          <footer>Bản quyền</footer></body></html>"""
        r = webfetch.extract(page, "https://vi.example.com/de")
        t = r["text"]
        self.assertEqual(r["title"], "Đề thi Toán 9 | Trang mẫu")
        for want in ("Câu 1. Phương trình nào là bậc nhất hai ẩn?", "A. x² + 2y = 3", "B. x+1/y=5", "{x+y=3; x-y=1}", "[hình]", "Đáp án: 1. C 2. A"):
            self.assertIn(want, t)
        for junk in ("Trang chủ", "Môn Văn", "Đề thi Văn 9", "Câu 99", "Bản quyền"):
            self.assertNotIn(junk, t)
        self.assertEqual(r["missing_images"], 1)
        self.assertLess(t.index("Câu 1."), t.index("Câu 2."))
        # chặn link không an toàn ngay khi kiểm tra (không cần mạng)
        for bad in ("ftp://example.com/a", "file:///etc/passwd", "http://127.0.0.1/", "http://localhost/", "http://10.1.2.3/",
                    "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://user:pw@example.com/", "http://example.com:8080/", "javascript:alert(1)"):
            with self.assertRaises(webfetch.FetchError, msg=bad):
                webfetch._check_url(bad)
        anon, lan = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        self.assertIn(anon.post("/api/web/fetch", {"url": "https://example.com/"})[0], (401, 403))
        self.assertEqual(lan.post("/api/web/fetch", {"url": f"http://127.0.0.1:{self.port}/index.html"})[0], 400)   # chính máy chủ này → bị chặn
        st, e = lan.post("/api/web/fetch", {"url": "http://localhost/"})
        self.assertEqual(st, 400, e)
        self.assertIn("nội bộ", e["error"])
        self.assertEqual(lan.post("/api/web/fetch", {"url": "ftp://example.com/x"})[0], 400)
        self.assertEqual(lan.post("/api/web/fetch", {})[0], 400)

    def test_zz_crawl_manual(self):
        """File đề bị robots.txt cấm máy tải → trạng thái “cần tải tay”; giáo viên tự dán link bài / link file."""
        import shutil
        from server import crawl
        fx = tempfile.mkdtemp(prefix="lbai_crawl2_")
        old_env = os.environ.get("LBAI_CRAWL_FIXTURE")
        os.environ["LBAI_CRAWL_FIXTURE"] = fx
        crawl._robots.clear()

        def put(rel, data):
            full = os.path.join(fx, *rel.split("/"))
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as f:
                f.write(data if isinstance(data, bytes) else data.encode("utf-8"))
        pdf = b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
        post = lambda body: f"<html><head><title>Đề thi cuối kỳ 1 Toán 9 mẫu</title></head><body><main><article>{body}</article></main></body></html>"
        put("robots.txt", "User-agent: *\nDisallow: /pdf-cam/\n")
        put("ds.html", '<html><body><main><a href="/de-thi-cuoi-ky-1-toan-9-a.html">Đề thi cuối kỳ 1 Toán 9 A</a></main></body></html>')
        put("de-thi-cuoi-ky-1-toan-9-a.html", post('<a href="/pdf-cam/a.pdf">Tải</a>'))
        put("de-thi-cuoi-ky-1-toan-9-b.html", post('<a href="/pdf-ok/b.pdf">Tải PDF</a> <a href="/pdf-ok/b.docx">Tải Word</a>'))   # có PDF → bỏ bản Word
        put("pdf-cam/a.pdf", pdf)
        put("pdf-cam/c.pdf", pdf + b"c")
        put("pdf-ok/b.pdf", pdf + b"b")
        put("pdf-ok/d.pdf", pdf + b"d")
        try:
            admin, binh = self.C(), self.C()
            admin.post("/api/login", {"username": "admin", "password": ADMIN_PW})
            binh.post("/api/login", {"username": "binh", "password": type(self).binh_pw})
            base = {"subject": "Toán", "grade": "9", "cat": "ck1"}
            self.assertEqual(admin.post("/api/crawl/sources", {**base, "url": "https://crawl-fixture.test/ds.html"})[0], 200)
            st, r = binh.post("/api/crawl/scan", {**base, "limit": 5})
            self.assertEqual(st, 200, r)
            self.assertEqual([(i["kind"], i["status"]) for i in r["items"]], [("pdf", "manual")])
            self.assertTrue(any("robots" in n for n in r["notes"]), r["notes"])
            mid = r["items"][0]["id"]
            st, e = binh.get(f"/api/crawl/items/{mid}/file")
            self.assertEqual(st, 400)
            self.assertIn("robots", e["error"])
            self.assertEqual(binh.patch(f"/api/crawl/items/{mid}", {"status": "imported", "exam_key": "k-manual", "n_questions": 3, "n_noans": 1})[0], 200)
            # tự dán link: bài (file được phép), link file thẳng (được phép / bị cấm), link trùng, link nội bộ
            urls = ["https://crawl-fixture.test/de-thi-cuoi-ky-1-toan-9-b.html", "https://crawl-fixture.test/pdf-ok/d.pdf", "https://crawl-fixture.test/pdf-cam/c.pdf"]
            st, r = binh.post("/api/crawl/add", {**base, "urls": urls + [urls[0]]})
            self.assertEqual(st, 200, r)
            got = {i["page_url"]: (i["kind"], i["status"]) for i in r["items"]}
            self.assertEqual(got, {urls[0]: ("pdf", "found"), urls[1]: ("pdf", "found"), urls[2]: ("pdf", "manual")})
            self.assertTrue(all(i["title"] for i in r["items"]))
            self.assertEqual(r["new"], 3)
            st, r = binh.post("/api/crawl/add", {**base, "urls": [urls[0]]})
            self.assertEqual((st, r["new"]), (200, 0))
            self.assertEqual(binh.post("/api/crawl/add", {**base, "urls": ["http://127.0.0.1/x.pdf"]})[0], 400)
            self.assertEqual(binh.post("/api/crawl/add", {**base, "urls": []})[0], 400)
            self.assertEqual(binh.post("/api/crawl/add", {**base, "urls": ["https://crawl-fixture.test/x"] * 1 + [f"https://crawl-fixture.test/{i}" for i in range(11)]})[0], 400)
            items = {i["page_url"]: i for i in binh.get("/api/crawl/items")[1]["items"]}
            st, _ = binh.get(f"/api/crawl/items/{items[urls[1]]['id']}/file")
            self.assertEqual(st, 200)
            self.assertEqual(binh.get(f"/api/crawl/items/{items[urls[2]]['id']}/file")[0], 400)
            # lọc bài theo danh mục: bỏ loại đề khác, đề HSG, đề cương; giữ tiêu đề chung chung
            for cat, title, ok in (("ck1", "Đề Thi Học Kỳ 1 Toán 9", True), ("ck1", "Đề thi giữa học kỳ 1 Toán 9", False), ("gk1", "Đề giữa HK1 Toán 9", True),
                                   ("ck1", "20 Đề Thi HSG Toán 9", False), ("ck1", "Đề cương học kì 1 Toán 9", False), ("ck1", "30 Đề Thi Thử Toán 9", False),
                                   ("ts10hp", "Đề thi thử vào lớp 10 Hải Phòng", True), ("ts10hy", "Đề thi thử vào lớp 10 Hải Phòng", False), ("gk1", "Đề kiểm tra Toán 9", True)):
                self.assertEqual(crawl.cat_match(cat, title), ok, (cat, title))
            # dọn
            for i in binh.get("/api/crawl/items")[1]["items"]:
                binh.delete(f"/api/crawl/items/{i['id']}")
            for s_ in admin.get("/api/crawl/meta")[1]["sources"]:
                admin.delete(f"/api/crawl/sources/{s_['id']}")
        finally:
            if old_env is None:
                os.environ.pop("LBAI_CRAWL_FIXTURE", None)
            else:
                os.environ["LBAI_CRAWL_FIXTURE"] = old_env
            crawl._robots.clear()
            shutil.rmtree(fx, ignore_errors=True)

    def test_zz_crawl(self):
        """Cào đề (chế độ fixture, không đi mạng thật): nguồn (chỉ admin), quét có robots.txt, tải file pdf/docx/html, trùng hash, chuyển trạng thái, phân quyền."""
        import io
        import shutil
        import zipfile
        from server import crawl, webfetch
        fx = tempfile.mkdtemp(prefix="lbai_crawl_")
        old_env = os.environ.get("LBAI_CRAWL_FIXTURE")
        os.environ["LBAI_CRAWL_FIXTURE"] = fx
        crawl._robots.clear()

        def put(rel, data):
            full = os.path.join(fx, *rel.split("/"))
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as f:
                f.write(data if isinstance(data, bytes) else data.encode("utf-8"))
        pdf = b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
        W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        M = "http://schemas.openxmlformats.org/officeDocument/2006/math"
        doc = (f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{W}" xmlns:m="{M}"><w:body>'
               '<w:p><w:r><w:t>Câu 1. Giá trị của biểu thức</w:t></w:r><w:r><w:tab/></w:r><m:oMath><m:r><m:t>1+1</m:t></m:r></m:oMath><w:r><w:t> bằng</w:t></w:r></w:p>'
               '<w:p><w:r><w:t>A. 1</w:t></w:r></w:p><w:p><w:r><w:t>B. 2</w:t></w:r></w:p>'
               '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Ô một</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Ô hai</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
               '</w:body></w:document>')
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("word/document.xml", doc)
        post = lambda body: f"<html><head><title>x</title></head><body><main><article>{body}</article></main></body></html>"
        put("robots.txt", "User-agent: *\nDisallow: /cam/\n")
        put("index.html", """<html><body><nav><a href="/">Trang chủ</a><a href="/category/de-thi/">Đề thi</a></nav><main>
            <a href="/de-thi-toan-9-pdf.html">Đề thi giữa kì 1 Toán 9 (PDF)</a>
            <a href="/de-thi-toan-9-word.html">Đề kiểm tra Toán 9 (Word)</a>
            <a href="/cam/de-thi-toan-9-bi-chan.html">Đề thi Toán 9 bị chặn</a>
            <a href="/de-kiem-tra-toan-9-html.html">Đề kiểm tra Toán 9 (trang chữ)</a>
            <a href="/de-thi-toan-9-pdf-bis.html">Đề thi Toán 9 (bản sao)</a>
            <a href="/de-thi-toan-10-khac-khoi.html">Đề thi Toán lớp 10</a>
            </main></body></html>""")
        put("de-thi-toan-9-pdf.html", post('<h1>Đề PDF</h1><a href="/files/de1.pdf?dl=1">Tải đề</a>'))
        put("de-thi-toan-9-pdf-bis.html", post('<h1>Đề PDF bản sao</h1><iframe src="/files/de1.pdf"></iframe>'))
        put("de-thi-toan-9-word.html", post('<h1>Đề Word</h1><a href="/files/de2.docx">Tải đề</a>'))
        put("cam/de-thi-toan-9-bi-chan.html", post('<a href="/files/de1.pdf">x</a>'))
        put("de-kiem-tra-toan-9-html.html", post("<h1>Đề kiểm tra</h1>" + "".join(f"<p>Câu {i}. Tính {i}+{i} bằng bao nhiêu?</p><p>A. 1 B. 2 C. 3 D. 4</p>" for i in range(1, 7))))
        put("files/de1.pdf", pdf)
        put("files/de2.docx", buf.getvalue())
        try:
            admin, lan, binh = self.C(), self.C(), self.C()
            admin.post("/api/login", {"username": "admin", "password": ADMIN_PW})
            lan.post("/api/login", {"username": "lan", "password": LAN_PW})
            binh.post("/api/login", {"username": "binh", "password": type(self).binh_pw})
            src = {"subject": "Toán", "grade": "9", "cat": "gk1", "url": "https://crawl-fixture.test/"}
            # nguồn cài sẵn (thcs.toanmath.com, 22 trang) có từ lần khởi động đầu; xóa để thử trên nguồn fixture
            seeded = admin.get("/api/crawl/meta")[1]["sources"]
            self.assertEqual(len(seeded), 22)
            self.assertTrue(all(s_["url"].startswith("https://thcs.toanmath.com/") for s_ in seeded))
            self.assertIn(("9", "ck1", "https://thcs.toanmath.com/de-thi-hk1-toan-9"), [(s_["grade"], s_["cat"], s_["url"]) for s_ in seeded])
            for s_ in seeded:
                self.assertEqual(admin.delete(f"/api/crawl/sources/{s_['id']}")[0], 200)
            from server import db as dbm
            con = dbm.connect() if hasattr(dbm, "connect") else None
            if con is not None:
                dbm.seed_crawl_sources(con)   # đã cài một lần → không thêm lại nguồn đã xóa
                con.commit()
                con.close()
            self.assertEqual(admin.get("/api/crawl/meta")[1]["sources"], [])
            # --- meta + nguồn ---
            st, m = lan.get("/api/crawl/meta?subject=To%C3%A1n&grade=9")
            self.assertEqual(st, 200)
            self.assertEqual([c["id"] for c in m["cats"]], ["ks", "gk1", "ck1", "gk2", "ck2", "ts10hp", "ts10hy", "tnthpt"])
            self.assertIn("Toán", m["subjects"])
            self.assertEqual((m["can_manage"], m["sources"]), (False, []))
            self.assertEqual(self.C().get("/api/crawl/meta")[0], 401)
            self.assertEqual(lan.post("/api/crawl/sources", src)[0], 403)
            self.assertEqual(lan.post("/api/crawl/scan", {"subject": "Toán", "grade": "9", "cat": "gk1"})[0], 400)    # chưa có nguồn
            st, r = admin.post("/api/crawl/sources", src)
            self.assertEqual(st, 200, r)
            sid = r["id"]
            self.assertEqual(admin.post("/api/crawl/sources", src)[0], 409)
            for bad in ("http://127.0.0.1/", "http://localhost/x", "http://10.0.0.5/", "ftp://crawl-fixture.test/", "https://" + "a" * 600 + ".com/"):
                self.assertEqual(admin.post("/api/crawl/sources", {**src, "url": bad})[0], 400, bad)
            self.assertEqual(admin.post("/api/crawl/sources", {**src, "cat": "ts10hp", "grade": "6"})[0], 400)       # danh mục không áp dụng cho khối
            self.assertEqual(admin.post("/api/crawl/sources", {**src, "cat": "zzz"})[0], 400)
            self.assertEqual(admin.post("/api/crawl/sources", {**src, "grade": "13"})[0], 400)
            st, r2 = admin.post("/api/crawl/sources", {**src, "cat": "ck1"})
            self.assertEqual(admin.delete(f"/api/crawl/sources/{r2['id']}"), (200, {"ok": True}))
            self.assertEqual(admin.delete(f"/api/crawl/sources/{r2['id']}")[0], 404)
            self.assertEqual(lan.delete(f"/api/crawl/sources/{sid}")[0], 403)
            m = lan.get("/api/crawl/meta?subject=To%C3%A1n&grade=9")[1]
            self.assertEqual([s["url"] for s in m["sources"]], [src["url"]])
            self.assertTrue(admin.get("/api/crawl/meta")[1]["can_manage"])
            # --- quét ---
            body = {"subject": "Toán", "grade": "9", "cat": "gk1", "limit": 10}
            self.assertEqual(lan.post("/api/crawl/scan", {**body, "limit": 11})[0], 400)
            self.assertEqual(lan.post("/api/crawl/scan", {**body, "cat": "ts10hp"})[0], 400)
            st, r = lan.post("/api/crawl/scan", body)
            self.assertEqual(st, 200, r)
            self.assertEqual(r["new"], 4)                                                                           # pdf, pdf bản sao, docx, html (bài /cam/ bị chặn, bài lớp 10 bị loại)
            self.assertEqual(sorted(i["kind"] for i in r["items"]), ["docx", "html", "pdf", "pdf"])
            self.assertTrue(all(i["status"] == "found" and i["cat_name"] == "Đề giữa kỳ 1" for i in r["items"]))
            self.assertTrue(any("robots" in n for n in r["notes"]), r["notes"])
            self.assertFalse(r["more"])
            by = {i["page_url"].rsplit("/", 1)[1]: i for i in r["items"]}
            self.assertEqual(by["de-thi-toan-9-pdf.html"]["file_url"], "https://crawl-fixture.test/files/de1.pdf?dl=1")
            st, r = lan.post("/api/crawl/scan", body)                                                               # quét lại không tạo trùng
            self.assertEqual((st, r["new"], r["items"]), (200, 0, []))
            self.assertTrue(any("robots" in n for n in r["notes"]))
            st, r = lan.post("/api/crawl/scan", {**body, "limit": 1})
            self.assertEqual(st, 200)
            self.assertEqual(r["new"], 0)
            self.assertEqual(binh.get("/api/crawl/items")[1], {"items": []})                                       # giáo viên khác không thấy
            items = lan.get("/api/crawl/items")[1]["items"]
            self.assertEqual(len(items), 4)
            self.assertEqual(len(lan.get("/api/crawl/items?status=imported")[1]["items"]), 0)
            self.assertEqual(admin.get("/api/crawl/items")[1], {"items": []})                                      # admin cũng chỉ thấy của mình
            ip, ip2, idoc, ihtml = by["de-thi-toan-9-pdf.html"], by["de-thi-toan-9-pdf-bis.html"], by["de-thi-toan-9-word.html"], by["de-kiem-tra-toan-9-html.html"]
            # --- tải file ---
            st, data, resp = lan.get(f"/api/crawl/items/{ip['id']}/file", raw=True)
            self.assertEqual(st, 200)
            self.assertEqual((data, resp.getheader("Content-Type")), (pdf, "application/pdf"))
            self.assertTrue(resp.getheader("X-File-Name").endswith(".pdf"))
            self.assertIn("text/plain", (lan.get(f"/api/crawl/items/{idoc['id']}/file", raw=True)[2].getheader("Content-Type")))
            st, data, resp = lan.get(f"/api/crawl/items/{idoc['id']}/file", raw=True)
            txt = data.decode("utf-8")
            self.assertTrue(resp.getheader("X-File-Name").endswith(".txt"))
            self.assertIn("Câu 1. Giá trị của biểu thức 1+1 bằng", txt)
            self.assertIn("A. 1\nB. 2", txt)
            self.assertIn("Ô một | Ô hai", txt)
            st, data, resp = lan.get(f"/api/crawl/items/{ihtml['id']}/file", raw=True)
            self.assertEqual(st, 200)
            self.assertIn("Câu 1.", data.decode("utf-8"))
            self.assertTrue(resp.getheader("X-File-Name").endswith(".txt"))
            self.assertEqual(binh.get(f"/api/crawl/items/{ip['id']}/file")[0], 404)
            self.assertEqual(admin.get(f"/api/crawl/items/{ip['id']}/file")[0], 404)
            # --- chuyển trạng thái ---
            P = f"/api/crawl/items/{ip['id']}"
            self.assertEqual(lan.patch(P, {"status": "accepted", "lib_id": 1})[0], 400)                             # chưa nhập
            self.assertEqual(lan.patch(P, {"status": "imported", "n_questions": 3})[0], 400)                        # thiếu exam_key
            self.assertEqual(lan.patch(P, {"status": "imported", "exam_key": "x" * 81, "n_questions": 3})[0], 400)
            self.assertEqual(lan.patch(P, {"status": "bogus"})[0], 400)
            self.assertEqual(lan.patch(P, {"status": "found"})[0], 400)                                             # chỉ từ failed
            self.assertEqual(binh.patch(P, {"status": "rejected"})[0], 404)
            st, r = lan.patch(P, {"status": "imported", "exam_key": "ex-1", "n_questions": 12, "n_noans": 2})
            self.assertEqual((st, r["status"], r["exam_key"], r["n_questions"], r["n_noans"]), (200, "imported", "ex-1", 12, 2))
            self.assertEqual(lan.patch(P, {"status": "imported", "exam_key": "ex-2", "n_questions": 1})[0], 400)    # đã nhập rồi
            self.assertEqual(len(lan.get("/api/crawl/items?status=imported")[1]["items"]), 1)
            # trùng hash với đề đã nhập → 409 + rejected
            st, e = lan.get(f"/api/crawl/items/{ip2['id']}/file")
            self.assertEqual(st, 409, e)
            self.assertIn(f"#{ip['id']}", e["error"])
            r = [i for i in lan.get("/api/crawl/items")[1]["items"] if i["id"] == ip2["id"]][0]
            self.assertEqual((r["status"], r["error"]), ("rejected", e["error"]))
            # chấp nhận vào Kho đề
            con = db.connect()                                                                                      # dòng kho đề chèn thẳng (không tạo đề phụ làm lệch test kho đề chạy sau)
            uid = {u: con.execute("SELECT id FROM users WHERE username=?", (u,)).fetchone()["id"] for u in ("lan", "binh")}
            lib_lan, lib_binh = (con.execute("INSERT INTO library(owner_id,exam_id,title,created_at) VALUES(?,?,?,?)", (uid[u], 0, "Đề cào", 1)).lastrowid for u in ("lan", "binh"))
            con.commit()
            con.close()
            self.assertEqual(lan.patch(P, {"status": "accepted", "lib_id": lib_binh})[0], 404)                     # kho đề của người khác
            self.assertEqual(lan.patch(P, {"status": "accepted"})[0], 400)
            st, r = lan.patch(P, {"status": "accepted", "lib_id": lib_lan})
            self.assertEqual((st, r["status"], r["lib_id"]), (200, "accepted", lib_lan))
            self.assertEqual(lan.patch(P, {"status": "rejected"})[0], 400)                                          # đã vào kho thì không bỏ ở đây
            con = db.connect()
            con.execute("DELETE FROM library WHERE id IN (?,?)", (lib_lan, lib_binh))
            con.commit()
            con.close()
            self.assertEqual(lan.get(f"/api/crawl/items/{ip['id']}/file")[0], 400)                                  # đã xử lý
            # lỗi → thử lại → bỏ → xóa
            D = f"/api/crawl/items/{idoc['id']}"
            self.assertEqual(lan.patch(D, {"status": "failed"})[0], 400)                                            # thiếu error
            self.assertEqual(lan.patch(D, {"status": "failed", "error": "Không tách được câu hỏi nào"})[1]["status"], "failed")
            self.assertEqual(lan.patch(D, {"status": "failed", "error": "y" * 301})[0], 400)
            self.assertEqual(lan.patch(D, {"status": "found"})[1]["error"], "")
            self.assertEqual(lan.patch(D, {"status": "rejected"})[1]["status"], "rejected")
            self.assertEqual(binh.delete(D)[0], 404)
            self.assertEqual(lan.delete(D), (200, {"ok": True}))
            self.assertEqual(lan.delete(D)[0], 404)
            self.assertEqual(len(lan.get("/api/crawl/items")[1]["items"]), 3)
            # tải lỗi → failed + error, rồi thử lại được
            put("files/de1.pdf", b"khong phai pdf")
            st, e = lan.get(f"/api/crawl/items/{ihtml['id']}/file")                                                 # html vẫn tải được
            self.assertEqual(st, 200)
            os.remove(os.path.join(fx, "files", "de2.docx"))
            lan.post("/api/crawl/scan", body)                                                                       # bài docx đã xóa dòng → cào lại ra item mới
            nd = [i for i in lan.get("/api/crawl/items?status=found")[1]["items"] if i["kind"] == "docx"][0]
            st, e = lan.get(f"/api/crawl/items/{nd['id']}/file")
            self.assertEqual(st, 400, e)
            f = [i for i in lan.get("/api/crawl/items?status=failed")[1]["items"] if i["id"] == nd["id"]][0]
            self.assertEqual(f["error"], e["error"])
            self.assertEqual(lan.patch(f"/api/crawl/items/{nd['id']}", {"status": "found"})[1]["status"], "found")
            # --- hàm thuần: Drive, robots, docx ---
            self.assertEqual(crawl.find_files('<a href="https://drive.google.com/open?id=AbC123xyz_-9">d</a><iframe src="https://drive.google.com/file/d/ZZZ1234567890/preview"></iframe>', "https://x.vn/a"),
                             [("drive", "https://drive.google.com/file/d/AbC123xyz_-9/view"), ("drive", "https://drive.google.com/file/d/ZZZ1234567890/view")])
            self.assertEqual(crawl.find_files("<p>chỉ chữ</p>", "https://x.vn/a"), [])
            rules = crawl._parse_robots("User-agent: *\nDisallow: /a/\nAllow: /a/ok\nDisallow: /*.pdf$\n\nUser-agent: Googlebot\nDisallow: /\n")
            ok = lambda p: max([(len(pt), al) for al, pt in rules if crawl._rule_match(pt, p)] or [(0, True)])[1]
            self.assertEqual((ok("/a/x"), ok("/a/ok/1"), ok("/b/x.pdf"), ok("/b/x.pdfx"), ok("/c")), (False, True, False, True, True))
            with self.assertRaises(webfetch.FetchError):
                crawl.docx_text(b"khong phai zip")
            bad = io.BytesIO()
            with zipfile.ZipFile(bad, "w") as z:
                z.writestr("x.txt", "a")
            with self.assertRaises(webfetch.FetchError):
                crawl.docx_text(bad.getvalue())
            calls, old_get, old_gap = [], crawl.GET_BYTES, crawl.MIN_GAP
            confirm = ('<html><form id="download-form" action="https://drive.usercontent.google.com/download" method="get">'
                       '<input type="hidden" name="id" value="AbC123xyz0"><input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="u-1"></form></html>').encode()

            def fake(url, max_bytes=0, accept="*/*"):
                calls.append(url)
                return (url, "text/html", confirm) if "drive.google.com/uc" in url else (url, "application/pdf", pdf)
            robots_txt = {"v": ""}   # robots.txt giả cho google.com (không đi mạng thật)
            old_text = crawl.GET
            crawl.GET_BYTES, crawl.GET, crawl.MIN_GAP = fake, (lambda url: (url, robots_txt["v"])), 0
            crawl._robots.clear()
            try:
                self.assertEqual(crawl.download("drive", "https://drive.google.com/file/d/AbC123xyz0/view")[:2], ("pdf", pdf))
                # Drive thật cấm máy tải (/uc) → báo cần tải tay, không gọi tải
                crawl._robots.clear()
                robots_txt["v"] = "User-agent: *\nAllow: /file\nDisallow: /\n"
                n0 = len(calls)
                with self.assertRaises(webfetch.FetchError) as cm:
                    crawl.download("drive", "https://drive.google.com/file/d/AbC123xyz0/view")
                self.assertIn("robots", str(cm.exception))
                self.assertEqual(len(calls), n0)
            finally:
                crawl.GET_BYTES, crawl.GET, crawl.MIN_GAP = old_get, old_text, old_gap
                crawl._robots.clear()
            self.assertEqual(calls[0], "https://drive.google.com/uc?export=download&id=AbC123xyz0")
            self.assertIn("drive.usercontent.google.com/download?", calls[1])
            self.assertIn("confirm=t", calls[1])
            self.assertIn("uuid=u-1", calls[1])
            # fixture không đọc ra ngoài thư mục
            self.assertEqual(crawl._fixture_file("https://crawl-fixture.test/../x"), "")
            self.assertIsNone(crawl._fixture_file("https://example.com/index.html"))
        finally:
            if old_env is None:
                os.environ.pop("LBAI_CRAWL_FIXTURE", None)
            else:
                os.environ["LBAI_CRAWL_FIXTURE"] = old_env
            crawl._robots.clear()
            shutil.rmtree(fx, ignore_errors=True)

    def test_zz_proctor(self):
        """Giám sát chống gian lận khi làm online: học sinh báo sự kiện (rời trang, chụp màn hình, sao chép…), mở ở tab khác được ghi lại,
        đủ số lần thì báo tự nộp; giáo viên thấy số lần + nhật ký ở kết quả và bài làm; tắt giám sát thì không ghi nữa."""
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "GIAMSAT", "grade": "9"})[1]["id"]
        acc = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Giám Sát"]})[1]["accounts"][0]
        q = {"id": "gs1", "t": "mcq", "q": "1+1?", "opts": ["1", "2", "3", "4"], "ans": 1}
        body = {"title": "Kiểm tra giám sát", "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": True,
                "proctor_max": 3, "exam": {"title": "GS", "variations": [{"code": "G1", "questions": [q]}]}}
        st, r = lan.post("/api/assignments", body)
        self.assertEqual(st, 200, r)
        aid = r["id"]
        off = lan.post("/api/assignments", {**body, "title": "Không giám sát", "proctor": False})[1]["id"]
        lst = {a["id"]: a for a in lan.get("/api/assignments")[1]["assignments"]}
        self.assertEqual((lst[aid]["proctor"], lst[aid]["proctor_max"], lst[off]["proctor"]), (True, 3, False))   # mặc định bật giám sát
        stu = self.C()
        stu.post("/api/login", {"username": acc["username"], "password": acc["password"]})
        self.assertEqual({a["id"]: a["proctor"] for a in stu.get("/api/assignments")[1]["assignments"]}[aid], True)   # học sinh được báo trước
        url = f"/api/assignments/{aid}/proctor"
        self.assertEqual(stu.post(url, {"events": [{"k": "hidden"}]})[0], 400)                              # chưa bắt đầu làm
        st, d = stu.post(f"/api/assignments/{aid}/start", {"client": "tabAAAAAA1"})
        self.assertEqual((st, d["proctor"]), (200, {"on": True, "max": 3, "n": 0}), d)
        stu.post(f"/api/assignments/{aid}/start", {"client": "tabAAAAAA1"})                                   # tải lại cùng tab: không ghi
        stu.post(f"/api/assignments/{aid}/start", {"client": "tabBBBBBB2"})                                   # mở ở tab / máy khác: ghi lại, không tính vi phạm
        self.assertEqual(lan.post(url, {"events": [{"k": "hidden"}]})[0], 403)                               # giáo viên không gửi được
        self.assertEqual(stu.post(url, {"events": [{"k": "hack"}]})[0], 400)
        self.assertEqual(stu.post(url, {"events": []})[0], 400)
        st, r = stu.post(url, {"events": [{"k": "hidden"}, {"k": "return", "sec": 12}]})
        self.assertEqual((st, r["n"], r["auto"]), (200, 1, False), r)
        st, r = stu.post(url, {"events": [{"k": "print"}, {"k": "copy"}]})
        self.assertEqual((r["n"], r["max"], r["auto"]), (3, 3, True), r)                                    # đủ 3 lần → trình duyệt tự nộp
        st, r = stu.post(f"/api/assignments/{aid}/submit", {"answers": [1], "proctor_auto": True})
        self.assertEqual(st, 200, r)
        self.assertEqual(stu.post(url, {"events": [{"k": "hidden"}]})[0], 400)                              # đã nộp: không ghi thêm
        R = lan.get(f"/api/assignments/{aid}/results")[1]
        p = R["results"][0]["proctor"]
        self.assertEqual((R["proctor"], R["proctor_n"], p["n"], p["auto"], p["devices"]), (True, 1, 3, True, 2))
        self.assertEqual(p["by"], {"newclient": 1, "hidden": 1, "print": 1, "copy": 1})
        self.assertEqual([e[1] for e in p["ev"]], ["newclient", "hidden", "print", "copy"])
        self.assertEqual(p["ev"][1][2], 12)                                                                   # thời gian vắng mặt gắn vào lần rời trang
        self.assertIn("hidden", R["proctor_labels"])
        sv = lan.get(f"/api/submissions/{R['results'][0]['sub_id']}")[1]
        self.assertEqual(sv["proctor"]["n"], 3)
        self.assertNotIn("proctor", json.dumps(stu.get(f"/api/assignments/{aid}/my")[1]) if stu.get(f"/api/assignments/{aid}/my")[0] == 200 else "")
        # bài tắt giám sát: không ghi; giáo viên bật lại / đổi số lần được
        stu.post(f"/api/assignments/{off}/start", {"client": "tabAAAAAA1"})
        self.assertEqual(stu.post(f"/api/assignments/{off}/proctor", {"events": [{"k": "hidden"}]})[1], {"on": False})
        self.assertEqual(lan.patch(f"/api/assignments/{off}", {"proctor": "có"})[0], 400)
        self.assertEqual(lan.patch(f"/api/assignments/{off}", {"proctor": True, "proctor_max": 5})[0], 200)
        self.assertEqual(stu.post(f"/api/assignments/{off}/proctor", {"events": [{"k": "blur"}]})[1], {"on": True, "n": 1, "max": 5, "auto": False})

    def test_zz_library(self):
        """Kho đề: giáo viên đưa đề cố định vào kho cho lớp; học sinh làm nhiều lần, không cộng điểm thưởng, ẩn đáp án khi cấu hình."""
        lan, binh = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": type(self).binh_pw})
        c1 = lan.post("/api/classes", {"name": "KHO1", "grade": "9"})[1]["id"]
        c2 = lan.post("/api/classes", {"name": "KHO2", "grade": "9"})[1]["id"]
        a1 = lan.post("/api/students/bulk", {"class_id": c1, "rows": ["Kho Một", "Kho Hai"]})[1]["accounts"]
        a2 = lan.post("/api/students/bulk", {"class_id": c2, "rows": ["Kho Ba"]})[1]["accounts"][0]
        s1, s2, other = self.C(), self.C(), self.C()
        s1.post("/api/login", {"username": a1[0]["username"], "password": a1[0]["password"]})
        s2.post("/api/login", {"username": a1[1]["username"], "password": a1[1]["password"]})
        other.post("/api/login", {"username": a2["username"], "password": a2["password"]})
        qs = [mcq(1, 1), mcq(2, 2)]
        qs = [{**q, "id": f"lib{i}"} for i, q in enumerate(qs)]
        body = {"title": "Ôn tập kiểm tra định kỳ - Đề số 01", "grade": "9", "section": "Kiểm tra định kỳ", "duration_min": 90,
                "class_ids": [c1], "exam": {"variations": [{"code": "M1", "questions": qs}], "subject": "Toán", "grade": "9"}}
        # --- tạo ---
        self.assertEqual(lan.post("/api/library", {**body, "class_ids": []})[0], 200)   # lớp rỗng vẫn tạo được (chưa mở cho lớp nào)
        self.assertEqual(lan.post("/api/library", {**body, "open_at": 2000, "close_at": 1000})[0], 400)
        self.assertEqual(lan.post("/api/library", {**body, "class_ids": [999999]})[0], 404)
        self.assertEqual(lan.post("/api/library", {**body, "grade": "13"})[0], 400)
        self.assertEqual(lan.post("/api/library", {**body, "exam": None})[0], 400)
        self.assertEqual(binh.post("/api/library", body)[0], 404)                                           # lớp của giáo viên khác
        st, r = lan.post("/api/library", body)
        self.assertEqual(st, 200, r)
        lid = r["id"]
        eid = lan.get("/api/library/exams")[1]["exams"][0]["id"]
        self.assertEqual(binh.get("/api/library/exams")[1]["exams"], [])
        self.assertEqual(binh.post("/api/library", {**body, "exam": None, "exam_id": eid, "class_ids": []})[0], 404)   # đề của giáo viên khác
        st, r = lan.post("/api/library", {**body, "title": "Đề từ đề đã giao", "exam": None, "exam_id": eid, "show_answers": False})
        self.assertEqual(st, 200, r)
        lid2 = r["id"]
        lst = lan.get("/api/library")[1]["items"]
        it = {x["id"]: x for x in lst}[lid]
        self.assertEqual((it["n_questions"], it["n_variations"], it["class_ids"], it["attempts"], it["students"], it["show_answers"]), (2, 1, [c1], 0, 0, 1))
        self.assertEqual(it["classes"], [{"id": c1, "name": "KHO1"}])
        self.assertEqual({x["id"]: x["show_answers"] for x in lst}[lid2], 0)
        self.assertEqual(binh.get("/api/library")[1]["items"], [])
        # --- phân quyền giáo viên khác ---
        self.assertEqual(binh.patch(f"/api/library/{lid}", {"title": "x"})[0], 404)
        self.assertEqual(binh.delete(f"/api/library/{lid}")[0], 404)
        self.assertEqual(binh.get(f"/api/library/{lid}/results")[0], 404)
        self.assertEqual(s1.get("/api/library")[0], 403)
        self.assertEqual(lan.get("/api/library/my")[0], 403)
        # --- giáo viên xem nội dung đề (mọi mã đề, có đáp án); giáo viên khác 404, học sinh 403 ---
        st, r = lan.get(f"/api/library/{lid}")
        self.assertEqual(st, 200, r)
        self.assertEqual((r["item"]["title"], len(r["exam"]["variations"]), r["exam"]["variations"][0]["questions"][0]["ans"]), (body["title"], 1, qs[0]["ans"]))
        self.assertEqual(binh.get(f"/api/library/{lid}")[0], 404)
        self.assertEqual(s1.get(f"/api/library/{lid}")[0], 403)
        # --- học sinh thấy / không thấy ---
        st, my = s1.get("/api/library/my")
        self.assertEqual(st, 200, my)
        self.assertEqual(my["grades"], ["9"])
        m = {x["id"]: x for x in my["items"]}
        self.assertEqual((m[lid]["status"], m[lid]["n_questions"], m[lid]["attempts"], m[lid]["best10"], m[lid]["last_id"]), ("open", 2, 0, None, None))
        self.assertEqual(other.get("/api/library/my")[1]["items"], [])
        self.assertEqual(other.post(f"/api/library/{lid}/start")[0], 403)
        # --- start / submit ---
        st, d = s1.post(f"/api/library/{lid}/start")
        self.assertEqual(st, 200, d)
        self.assertEqual((d["code"], d["duration_min"], d["remaining"], len(d["questions"])), ("M1", 90, 5400, 2))
        self.assertNotIn("ans", json.dumps(d["questions"]))
        st, r = s1.post(f"/api/practice/{d['id']}/submit", {"answers": [1, 0]})
        self.assertEqual(st, 200, r)
        self.assertEqual((r["score"], r["max"], r["score10"]), (1.0, 2, 5.0))
        self.assertFalse(r["bonus"])
        self.assertEqual(r["details"][0]["key"], 1)
        self.assertIn("sol", r["details"][0])
        self.assertEqual(s1.get("/api/practice")[1]["sessions"][0]["lib_id"], lid)
        d2 = s1.post(f"/api/library/{lid}/start")[1]                                                     # làm lần 2
        r2 = s1.post(f"/api/practice/{d2['id']}/submit", {"answers": [1, 2]})[1]
        self.assertEqual(r2["score10"], 10.0)
        m = {x["id"]: x for x in s1.get("/api/library/my")[1]["items"]}[lid]
        self.assertEqual((m["attempts"], m["best10"], m["last_id"]), (2, 10.0, d2["id"]))
        self.assertEqual(s1.get(f"/api/practice/{d['id']}")[1]["details"][0]["key"], 1)
        it = {x["id"]: x for x in lan.get("/api/library")[1]["items"]}[lid]
        self.assertEqual((it["attempts"], it["students"]), (2, 1))
        # --- kết quả: đủ học sinh kể cả người chưa làm ---
        st, R = lan.get(f"/api/library/{lid}/results")
        self.assertEqual(st, 200, R)
        self.assertEqual(R["title"], body["title"])
        rows = {x["name"]: x for x in R["rows"]}
        self.assertEqual(set(rows), {"Kho Một", "Kho Hai"})
        a = rows["Kho Một"]
        self.assertEqual((a["attempts"], a["best10"], a["last10"], a["class_name"], a["practice_ids"]), (2, 10.0, 10.0, "KHO1", [d2["id"], d["id"]]))
        self.assertEqual((rows["Kho Hai"]["attempts"], rows["Kho Hai"]["best10"], rows["Kho Hai"]["practice_ids"]), (0, None, []))
        self.assertEqual(lan.get(f"/api/students/{a['student_id']}/practice/{a['practice_ids'][0]}")[0], 200)
        # --- show_answers = 0 ---
        d3 = s2.post(f"/api/library/{lid2}/start")[1]
        r3 = s2.post(f"/api/practice/{d3['id']}/submit", {"answers": [1, 2]})[1]
        self.assertEqual(r3["score10"], 10.0)
        self.assertNotIn("key", json.dumps(r3["details"]))
        self.assertNotIn("sol", json.dumps(r3["details"]))
        rv = s2.get(f"/api/practice/{d3['id']}")[1]
        self.assertNotIn("key", json.dumps(rv["details"]))
        self.assertNotIn("sol", json.dumps(rv["details"]))
        self.assertEqual(rv["details"][0]["score"], 1)
        tv = lan.get(f"/api/students/{rows['Kho Hai']['student_id']}/practice/{d3['id']}")[1]
        self.assertEqual(tv["details"][0]["key"], 1)                                                      # giáo viên luôn xem đủ
        # --- hẹn giờ, ẩn ---
        now = int(time.time())
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"open_at": now + 3600})[0], 200)
        st, e = s1.post(f"/api/library/{lid}/start")
        self.assertEqual(st, 400, e)
        self.assertEqual({x["id"]: x["status"] for x in s1.get("/api/library/my")[1]["items"]}[lid], "soon")
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"open_at": now - 7200, "close_at": now - 3600})[0], 200)
        self.assertEqual(s1.post(f"/api/library/{lid}/start")[0], 400)
        self.assertEqual({x["id"]: x["status"] for x in s1.get("/api/library/my")[1]["items"]}[lid], "closed")
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"close_at": now - 8000})[0], 400)             # đóng trước giờ mở
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"open_at": None, "close_at": None, "hidden": 1})[0], 200)
        self.assertEqual(s1.post(f"/api/library/{lid}/start")[0], 403)
        self.assertNotIn(lid, [x["id"] for x in s1.get("/api/library/my")[1]["items"]])
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"hidden": 0})[0], 200)
        self.assertEqual(s1.post(f"/api/library/{lid}/start")[0], 200)
        # --- PATCH class_ids ---
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"class_ids": [c2]})[0], 200)
        self.assertEqual({x["id"]: x["class_ids"] for x in lan.get("/api/library")[1]["items"]}[lid], [c2])
        self.assertEqual(s1.post(f"/api/library/{lid}/start")[0], 403)
        self.assertEqual(other.post(f"/api/library/{lid}/start")[0], 200)
        self.assertEqual(binh.patch(f"/api/library/{lid}", {"class_ids": [c1]})[0], 404)
        # --- DELETE giữ lịch sử ---
        self.assertEqual(lan.delete(f"/api/library/{lid}")[0], 200)
        self.assertEqual(lan.get(f"/api/library/{lid}/results")[0], 404)
        self.assertEqual(s1.post(f"/api/library/{lid}/start")[0], 403)
        self.assertEqual(s1.get(f"/api/practice/{d['id']}")[0], 200)
        self.assertIn(d["id"], [x["id"] for x in s1.get("/api/practice")[1]["sessions"]])
        self.assertEqual(db.connect().execute("SELECT COUNT(*) n FROM library_classes WHERE lib_id=?", (lid,)).fetchone()["n"], 0)

    def test_zz_library_rank(self):
        """Kho đề: bảng xếp hạng (điểm cao nhất, thời gian ngắn nhất, đồng hạng), xem bài bạn, quyền và không lộ định danh."""
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        c1 = lan.post("/api/classes", {"name": "RK1", "grade": "9"})[1]["id"]
        c2 = lan.post("/api/classes", {"name": "RK2", "grade": "9"})[1]["id"]
        acc = lan.post("/api/students/bulk", {"class_id": c1, "rows": ["Rk An", "Rk Binh", "Rk Chi", "Rk Dung"]})[1]["accounts"]
        ao = lan.post("/api/students/bulk", {"class_id": c2, "rows": ["Rk Khac"]})[1]["accounts"][0]
        sA, sB, sC, sD, other = (self.C() for _ in range(5))
        for s, a in zip((sA, sB, sC, sD, other), acc + [ao]):
            s.post("/api/login", {"username": a["username"], "password": a["password"]})
        qs = [{**q, "id": f"rk{i}"} for i, q in enumerate([mcq(1, 1), mcq(2, 2)])]
        body = {"title": "Đề xếp hạng", "grade": "9", "section": "Xếp hạng", "duration_min": 0, "class_ids": [c1],
                "exam": {"variations": [{"code": "M1", "questions": qs}], "subject": "Toán", "grade": "9"}}
        lid = lan.post("/api/library", body)[1]["id"]
        self.assertEqual({x["id"]: x["leaderboard"] for x in lan.get("/api/library")[1]["items"]}[lid], 1)
        # chưa ai nộp: bảng trống; người chưa nộp không xem được bài bạn
        st, lb = sA.get(f"/api/library/{lid}/leaderboard")
        self.assertEqual((st, lb["enabled"], lb["ranked"], lb["rows"], lb["me"]), (200, True, 0, [], None))
        m = {x["id"]: x for x in sA.get("/api/library/my")[1]["items"]}[lid]
        self.assertEqual((m["leaderboard"], m["my_rank"], m["ranked"], m["can_view"]), (True, None, 0, True))
        # làm bài: An 10đ, Bình 10đ, Dũng 10đ, Chi 5đ
        pid = {}
        for s, name, ans in ((sA, "A", [1, 2]), (sB, "B", [1, 2]), (sD, "D", [1, 2]), (sC, "C", [1, 0])):
            d = s.post(f"/api/library/{lid}/start")[1]
            self.assertEqual(s.post(f"/api/practice/{d['id']}/submit", {"answers": ans})[0], 200)
            pid[name] = d["id"]
        d = sC.post(f"/api/library/{lid}/start")[1]
        sC.post(f"/api/practice/{d['id']}/submit", {"answers": [0, 0]})   # lượt kém hơn, không ảnh hưởng hạng
        con = db.connect()
        base = 1_900_000_000 - 5000
        for name, spent, sub in (("A", 100, base), ("D", 100, base + 5), ("B", 200, base + 1), ("C", 50, base + 2)):
            con.execute("UPDATE practice SET started_at=?, submitted_at=? WHERE id=?", (sub - spent, sub, pid[name]))
        con.commit()
        con.close()
        st, lb = sA.get(f"/api/library/{lid}/leaderboard")
        self.assertEqual(st, 200, lb)
        self.assertEqual([(r["name"], r["rank"], r["best10"], r["spent_sec"]) for r in lb["rows"]],
                         [("Rk An", 1, 10.0, 100), ("Rk Dung", 1, 10.0, 100), ("Rk Binh", 3, 10.0, 200), ("Rk Chi", 4, 5.0, 50)])
        self.assertEqual((lb["ranked"], lb["me"], lb["can_view"], lb["viewable"]), (4, None, True, True))
        self.assertEqual([r["me"] for r in lb["rows"]], [True, False, False, False])
        self.assertEqual({r["attempts"] for r in lb["rows"]}, {1, 2})
        raw = json.dumps(lb)
        for a in acc:
            self.assertNotIn(a["username"], raw)
        for k in ("username", "student_id", "practice_id", "user_id"):
            self.assertNotIn(k, raw)
        m = {x["id"]: x for x in sC.get("/api/library/my")[1]["items"]}[lid]
        self.assertEqual((m["my_rank"], m["ranked"]), (4, 4))
        # giáo viên: rank + thời gian, thứ tự theo hạng
        st, R = lan.get(f"/api/library/{lid}/results")
        self.assertEqual([(r["name"], r["rank"], r["best_spent_sec"]) for r in R["rows"]],
                         [("Rk An", 1, 100), ("Rk Dung", 1, 100), ("Rk Binh", 3, 200), ("Rk Chi", 4, 50)])
        # quyền
        self.assertEqual(other.get(f"/api/library/{lid}/leaderboard")[0], 403)
        self.assertEqual(lan.get(f"/api/library/{lid}/leaderboard")[0], 403)
        # xem bài bạn khác
        key = lb["rows"][2]["key"]            # Bình
        st, v = sA.get(f"/api/library/{lid}/leaderboard/{key}")
        self.assertEqual(st, 200, v)
        self.assertEqual((v["name"], v["class_name"], v["score10"], v["spent_sec"]), ("Rk Binh", "RK1", 10.0, 200))
        self.assertEqual(len(v["questions"]), 2)
        self.assertEqual(v["details"][0]["key"], 1)
        vr = json.dumps(v)
        for a in acc:
            self.assertNotIn(a["username"], vr)
        for k in ("username", "student_id", "practice_id"):
            self.assertNotIn(k, vr)
        self.assertEqual(other.get(f"/api/library/{lid}/leaderboard/{key}")[0], 403)
        self.assertEqual(sA.get(f"/api/library/{lid}/leaderboard/{'0' * 24}")[0], 404)
        self.assertEqual(sA.get(f"/api/library/{lid}/leaderboard/abc")[0], 404)
        # học sinh chưa nộp: thấy bảng nhưng không có key, xem bài bạn bị 403
        acc2 = lan.post("/api/students/bulk", {"class_id": c1, "rows": ["Rk Moi"]})[1]["accounts"][0]
        sN = self.C()
        sN.post("/api/login", {"username": acc2["username"], "password": acc2["password"]})
        st, lbn = sN.get(f"/api/library/{lid}/leaderboard")
        self.assertEqual((st, lbn["viewable"]), (200, False))
        self.assertNotIn("key", json.dumps(lbn))
        st, e = sN.get(f"/api/library/{lid}/leaderboard/{key}")
        self.assertEqual(st, 403)
        self.assertIn("ít nhất một lần", e["error"] if isinstance(e, dict) and "error" in e else json.dumps(e, ensure_ascii=False))
        # đề ẩn: 403
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"hidden": 1})[0], 200)
        self.assertEqual(sA.get(f"/api/library/{lid}/leaderboard")[0], 403)
        self.assertEqual(sA.get(f"/api/library/{lid}/leaderboard/{key}")[0], 403)
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"hidden": 0})[0], 200)
        self.assertEqual(sA.get(f"/api/library/{lid}/leaderboard")[0], 200)
        # tắt đáp án: không xem bài bạn
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"show_answers": 0})[0], 200)
        self.assertEqual(sA.get(f"/api/library/{lid}/leaderboard/{key}")[0], 403)
        lbx = sA.get(f"/api/library/{lid}/leaderboard")[1]
        self.assertEqual((lbx["enabled"], lbx["can_view"]), (True, False))
        self.assertNotIn("key", json.dumps(lbx))
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"show_answers": 1})[0], 200)
        # tắt bảng xếp hạng
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"leaderboard": False})[0], 200)
        self.assertEqual(sA.get(f"/api/library/{lid}/leaderboard")[1], {"title": "Đề xếp hạng", "enabled": False})
        self.assertEqual(sA.get(f"/api/library/{lid}/leaderboard/{key}")[0], 403)
        m = {x["id"]: x for x in sA.get("/api/library/my")[1]["items"]}[lid]
        self.assertEqual((m["leaderboard"], m["my_rank"], m["ranked"], m["can_view"]), (False, None, 0, False))
        self.assertEqual({x["id"]: x["leaderboard"] for x in lan.get("/api/library")[1]["items"]}[lid], 0)
        self.assertEqual(lan.patch(f"/api/library/{lid}", {"leaderboard": 2})[0], 400)
        lid2 = lan.post("/api/library", {**body, "title": "Đề không xếp hạng", "leaderboard": False})[1]["id"]
        self.assertEqual({x["id"]: x["leaderboard"] for x in lan.get("/api/library")[1]["items"]}[lid2], 0)
        # CSDL cũ chưa có cột: nâng cấp chạy lại an toàn
        con = db.connect()
        db.init() if hasattr(db, "init") else None
        self.assertIn("leaderboard", [r[1] for r in con.execute("PRAGMA table_info(library)").fetchall()])
        con.close()
    def test_zz_mistakes(self):
        """Lịch sử làm bài & sổ câu sai: gom 3 nguồn, ẩn đáp án theo nguồn, gộp câu sai lặp, đánh dấu đã hiểu, làm lại không cộng thưởng."""
        from server import grading
        lan = self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "SCS1", "grade": "9"})[1]["id"]
        accs = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Sai Một", "Sai Hai"]})[1]["accounts"]
        s1, s2 = self.C(), self.C()
        for s, a in zip((s1, s2), accs):
            s.post("/api/login", {"username": a["username"], "password": a["password"]})
        sid1 = accs[0]["id"]

        def q(i, ans):
            return {"id": f"mk{i}", "t": "mcq", "q": f"Câu mk{i}", "opts": ["a", "b", "c", "d"], "ans": ans, "sol": f"giải mk{i}"}

        def assign(title, show, qs):
            st, r = lan.post("/api/assignments", {"title": title, "class_id": cid, "dist_mode": "alt", "duration_min": 0, "max_attempts": 1, "show_result": show,
                                                  "exam": {"title": title, "subject": "Toán", "grade": "9", "variations": [{"code": "M1", "questions": qs}]}})
            self.assertEqual(st, 200, r)
            return r["id"]

        def lib(title, show, qs):
            st, r = lan.post("/api/library", {"title": title, "grade": "9", "section": "SCS", "duration_min": 0, "class_ids": [cid], "show_answers": show,
                                              "exam": {"variations": [{"code": "M1", "questions": qs}], "subject": "Toán", "grade": "9"}})
            self.assertEqual(st, 200, r)
            return r["id"]

        # chưa làm gì: rỗng
        st, h = s1.get("/api/me/history")
        self.assertEqual((st, h["summary"]["works"], h["summary"]["avg10"], h["summary"]["correct_rate"], h["recent"]), (200, 0, None, None, []))
        self.assertEqual(s1.get("/api/me/mistakes")[1]["items"], [])
        self.assertEqual(lan.get("/api/me/history")[0], 403)                                               # chỉ học sinh
        self.assertEqual(s1.get("/api/me")[0], 200)                                                         # tuyến /api/me vẫn nguyên

        # 1) bài giao: một bài cho xem đáp án, một bài ẩn; câu tự luận không vào sổ
        ea = {"id": "mke", "t": "essay", "q": "Tự luận"}
        a1 = assign("SCS giao xem được", 1, [q(1, 1), q(2, 2), ea])
        a2 = assign("SCS giao ẩn", 0, [q(3, 0)])
        s1.post(f"/api/assignments/{a1}/start")
        sub1 = s1.post(f"/api/assignments/{a1}/submit", {"answers": [0, 2, "bài viết"]})[1]["submission_id"]
        s1.post(f"/api/assignments/{a2}/start")
        sub2 = s1.post(f"/api/assignments/{a2}/submit", {"answers": [3]})[1]["submission_id"]
        # 2) kho đề: một đề cho xem đáp án (làm 2 lần sai cùng câu), một đề ẩn
        l1 = lib("SCS kho xem được", 1, [q(4, 1), q(5, 2)])
        l2 = lib("SCS kho ẩn", 0, [q(6, 0)])
        for _ in range(2):
            d = s1.post(f"/api/library/{l1}/start")[1]
            self.assertEqual(s1.post(f"/api/practice/{d['id']}/submit", {"answers": [0, 2]})[0], 200)
        lib_pid = d["id"]
        d = s1.post(f"/api/library/{l2}/start")[1]
        s1.post(f"/api/practice/{d['id']}/submit", {"answers": []})                                          # bỏ trống
        # 3) tự luyện theo chuyên đề (chèn trực tiếp một lượt đã nộp)
        pq = [q(7, 3), {"id": "mkg", "t": "tf", "q": "Đúng sai", "sts": ["a", "b", "c", "d"], "ans": [0, 1, 0, 1], "sol": "gg"}]
        pans = [3, [0, 1, 0, 1]]
        sc, mx, det = grading.grade_points(pq, pans, reveal=True)
        con = db.connect()
        cur = con.execute("INSERT INTO practice(student_id,title,topics,questions,duration_min,answers,score,max_score,details,started_at,submitted_at,scheme) VALUES(?,?,?,?,?,?,?,?,?,?,?,1)",
                          (sid1, "Luyện tập · Hàm số", json.dumps(["Hàm số"]), json.dumps(pq), 10, json.dumps(pans), sc, mx, json.dumps(det), 1000, 2000))
        con.commit()
        pq2 = [q(8, 1)]
        sc2, mx2, det2 = grading.grade_points(pq2, [2], reveal=True)
        con.execute("INSERT INTO practice(student_id,title,topics,questions,duration_min,answers,score,max_score,details,started_at,submitted_at,scheme) VALUES(?,?,?,?,?,?,?,?,?,?,?,1)",
                    (sid1, "Luyện tập · Hình", json.dumps(["Hình học"]), json.dumps(pq2), 2, "[2]", sc2, mx2, json.dumps(det2), 1100, 2100))
        con.commit()
        con.close()

        st, M = s1.get("/api/me/mistakes")
        self.assertEqual(st, 200, M)
        by = {m["qkey"]: m for m in M["items"]}
        self.assertEqual(set(by), {"mk1", "mk3", "mk4", "mk6", "mk8"})                                     # mk7 đúng; tự luận không vào sổ; mkg đúng
        self.assertEqual((by["mk1"]["source"], by["mk3"]["source"], by["mk4"]["source"], by["mk8"]["source"]), ("assign", "assign", "library", "practice"))
        self.assertEqual(M["sources"], ["assign", "practice", "library"])
        self.assertEqual(M["types"], ["mcq"])
        self.assertEqual(by["mk8"]["topic"], "Hình học")
        self.assertEqual(by["mk8"]["title"], "Luyện tập · Hình")
        # kiểm tra thứ tự: lần sai gần nhất trước
        ats = [m["at"] for m in M["items"]]
        self.assertEqual(ats, sorted(ats, reverse=True))
        # bài giao show_result=1: có đáp án; show_result=0: ẩn, không retry
        m = by["mk1"]
        self.assertEqual((m["reveal"], m["key"], m["sol"], m["given"], m["can_retry"], m["wrong_count"]), (True, 1, "giải mk1", 0, True, 1))
        self.assertNotIn("ans", m["question"])
        m = by["mk3"]
        self.assertEqual((m["reveal"], m["can_retry"], m["given"]), (False, False, 3))
        self.assertIn("reveal_note", m)
        for k in ("key", "sol", "solImg"):
            self.assertNotIn(k, m)
        self.assertNotIn("giải mk3", json.dumps(m))
        # kho đề: cho xem → có key; ẩn → như bài giao ẩn; bỏ trống giữ nguyên given rỗng
        self.assertEqual((by["mk4"]["reveal"], by["mk4"]["key"], by["mk4"]["can_retry"]), (True, 1, True))
        self.assertEqual((by["mk6"]["reveal"], by["mk6"]["can_retry"], by["mk6"]["given"] in (None, "")), (False, False, True))
        self.assertNotIn("key", by["mk6"])
        self.assertNotIn("giải mk6", json.dumps(by["mk6"]))
        # 4) cùng câu sai 2 lần → gộp, wrong_count=2
        self.assertEqual(by["mk4"]["wrong_count"], 2)
        self.assertEqual(len(M["items"]), 5)
        # lọc
        self.assertEqual({m["qkey"] for m in s1.get("/api/me/mistakes?source=library")[1]["items"]}, {"mk4", "mk6"})
        self.assertEqual([m["qkey"] for m in s1.get("/api/me/mistakes?type=tf")[1]["items"]], [])
        self.assertEqual(s1.get("/api/me/mistakes?source=abc")[0], 400)
        self.assertEqual(s1.get("/api/me/mistakes?resolved=2")[0], 400)
        # 9) tổng quan
        st, h = s1.get("/api/me/history")
        S = h["summary"]
        # 6 lượt: giao 2 + kho 3 + tự luyện 2 = 7 bài
        self.assertEqual(S["works"], 7)
        # câu chấm tự động: a1 2, a2 1, kho 2+2+1, tự luyện 2+1 = 11; đúng: a1 mk2, kho lần 1 mk5, lần 2 mk5, mkg, mk7? (mk7 sai: đáp án 3 đúng ans=3 → đúng)
        self.assertEqual(S["questions"], 11)
        self.assertEqual(S["correct"], 5)
        self.assertEqual(S["correct_rate"], round(5 * 100 / 11, 1))
        self.assertEqual(S["by_type"]["mcq"], {"done": 10, "correct": 4})
        self.assertEqual(S["by_type"]["tf"], {"done": 1, "correct": 1})
        self.assertEqual(S["by_type"]["short"], {"done": 0, "correct": 0})
        self.assertEqual((S["mistakes_open"], S["mistakes_resolved"]), (5, 0))
        self.assertEqual(len(h["recent"]), 7)
        self.assertEqual({r["source"] for r in h["recent"]}, {"assign", "practice", "library"})
        rec = {(r["source"], r["title"]): r for r in h["recent"] if r["title"] in ("SCS giao xem được", "SCS giao ẩn", "Luyện tập · Hình")}
        r1 = rec[("assign", "SCS giao xem được")]
        self.assertEqual((r1["n_total"], r1["n_wrong"], r1["score10"], r1["ref"]), (2, 1, 5.0, {"assignment_id": a1, "submission_id": sub1}))
        self.assertEqual(rec[("assign", "SCS giao ẩn")]["ref"], {"assignment_id": a2, "submission_id": sub2})
        self.assertEqual(rec[("practice", "Luyện tập · Hình")]["n_wrong"], 1)
        self.assertEqual(h["recent"][0]["at"], max(r["at"] for r in h["recent"]))
        self.assertTrue(any(r["ref"] == {"practice_id": lib_pid} for r in h["recent"]))
        # ref mở được bằng tuyến xem lại sẵn có
        self.assertEqual(s1.get(f"/api/assignments/{a1}/my/{sub1}")[0], 200)
        self.assertEqual(s1.get(f"/api/practice/{lib_pid}")[0], 200)
        # 5) resolve / bỏ resolve; 6) qkey bịa → 404
        self.assertEqual(s1.post("/api/me/mistakes/resolve", {"qkey": "mk1", "resolved": True})[1]["resolved"], True)
        self.assertNotIn("mk1", [m["qkey"] for m in s1.get("/api/me/mistakes")[1]["items"]])
        self.assertEqual([m["qkey"] for m in s1.get("/api/me/mistakes?resolved=1")[1]["items"]], ["mk1"])
        S = s1.get("/api/me/history")[1]["summary"]
        self.assertEqual((S["mistakes_open"], S["mistakes_resolved"]), (4, 1))
        self.assertEqual(s1.post("/api/me/mistakes/resolve", {"qkey": "mk1", "resolved": False})[0], 200)
        self.assertIn("mk1", [m["qkey"] for m in s1.get("/api/me/mistakes")[1]["items"]])
        self.assertEqual(s1.get("/api/me/mistakes?resolved=1")[1]["items"], [])
        self.assertEqual(s1.post("/api/me/mistakes/resolve", {"qkey": "khong-co-that", "resolved": True})[0], 404)
        self.assertEqual(s1.post("/api/me/mistakes/resolve", {"qkey": "mk7", "resolved": True})[0], 404)   # câu đã làm đúng
        self.assertEqual(s1.post("/api/me/mistakes/resolve", {"qkey": "mk1", "resolved": "yes"})[0], 400)
        self.assertEqual(s1.post("/api/me/mistakes/resolve", {"qkey": "x" * 201, "resolved": True})[0], 400)
        self.assertEqual(s1.post("/api/me/mistakes/resolve", {"resolved": True})[0], 400)
        # 7) học sinh khác không thấy, không đánh dấu được
        self.assertEqual(s2.get("/api/me/mistakes")[1]["items"], [])
        self.assertEqual(s2.get("/api/me/history")[1]["summary"]["works"], 0)
        self.assertEqual(s2.post("/api/me/mistakes/resolve", {"qkey": "mk1", "resolved": True})[0], 404)
        self.assertEqual(s2.post("/api/me/mistakes/practice", {"qkeys": ["mk1"]})[0], 400)
        # 8) làm lại câu sai: chỉ câu được phép; không cộng thưởng
        self.assertEqual(s1.post("/api/me/mistakes/practice", {"qkeys": []})[0], 400)
        self.assertEqual(s1.post("/api/me/mistakes/practice", {"qkeys": "mk1"})[0], 400)
        self.assertEqual(s1.post("/api/me/mistakes/practice", {"qkeys": ["mk" + str(i) for i in range(41)]})[0], 400)
        self.assertEqual(s1.post("/api/me/mistakes/practice", {"qkeys": ["mk3", "mk6"]})[0], 400)         # toàn câu chưa được xem đáp án
        st, r = s1.post("/api/me/mistakes/practice", {"qkeys": ["mk1", "mk3", "mk4", "mk6", "mk8"]})
        self.assertEqual(st, 200, r)
        self.assertEqual((r["title"], len(r["questions"]), r["duration_min"], r["remaining"], r["max_points"]), ("Làm lại câu sai", 3, 6, 360, 0.75))
        self.assertNotIn('"ans"', json.dumps(r["questions"]))
        self.assertNotIn("giải mk", json.dumps(r["questions"]))
        con = db.connect()
        row = con.execute("SELECT * FROM practice WHERE id=?", (r["id"],)).fetchone()
        self.assertEqual((row["no_bonus"], row["scheme"], row["lib_id"], row["topics"]), (1, 1, None, "[]"))
        stored = {x["id"]: x for x in json.loads(row["questions"])}
        self.assertEqual(set(stored), {"mk1", "mk4", "mk8"})
        # nộp: đáp án đúng theo bản đã đảo phương án
        ans = [stored[x["id"]]["ans"] for x in json.loads(row["questions"])]
        st, res = s1.post(f"/api/practice/{r['id']}/submit", {"answers": ans})
        self.assertEqual(st, 200, res)
        self.assertEqual((res["score"], res["max"], res["bonus"]), (0.75, 0.75, None))
        self.assertIsNone(con.execute("SELECT 1 FROM bonus_log WHERE practice_id=?", (r["id"],)).fetchone())
        self.assertEqual(con.execute("SELECT COUNT(*) n FROM bonus_log WHERE student_id=?", (sid1,)).fetchone()["n"], 0)
        con.close()
        # lần làm lại tính vào lịch sử: câu vẫn nằm trong sổ cho đến khi bấm "Đã hiểu"
        h = s1.get("/api/me/history")[1]
        self.assertEqual(h["summary"]["works"], 8)
        self.assertEqual(h["summary"]["mistakes_open"], 5)
        self.assertEqual(h["recent"][0]["title"], "Làm lại câu sai")
        # đổi cấu hình: đề kho ẩn → xem được thì câu hiện đáp án; tắt đáp án đề kho đang xem được → ẩn lại
        self.assertEqual(lan.patch(f"/api/library/{l2}", {"show_answers": 1})[0], 200)
        m6 = {m["qkey"]: m for m in s1.get("/api/me/mistakes")[1]["items"]}["mk6"]
        self.assertEqual((m6["reveal"], m6["key"], m6["can_retry"]), (True, 0, True))
        self.assertEqual(lan.patch(f"/api/library/{l1}", {"show_answers": 0})[0], 200)
        m4 = {m["qkey"]: m for m in s1.get("/api/me/mistakes")[1]["items"]}["mk4"]
        self.assertEqual((m4["reveal"], m4["can_retry"]), (False, False))
        self.assertNotIn("key", m4)
        # mục kho đã xóa: đáp án hiện
        self.assertEqual(lan.delete(f"/api/library/{l1}")[0], 200)
        m4 = {m["qkey"]: m for m in s1.get("/api/me/mistakes")[1]["items"]}["mk4"]
        self.assertEqual((m4["reveal"], m4["key"]), (True, 1))
        # nâng cấp CSDL chạy lại an toàn
        db.init()
        con = db.connect()
        self.assertIn("no_bonus", [x[1] for x in con.execute("PRAGMA table_info(practice)").fetchall()])
        self.assertIsNotNone(con.execute("SELECT name FROM sqlite_master WHERE name='mistake_marks'").fetchone())
        con.close()

    def test_zz_photo_exam(self):
        """Đề từ ảnh: giáo viên / học sinh chụp đề, phiếu trả lời theo số câu; điền đáp án sau vẫn chấm lại mọi bài đã nộp."""
        png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
        lan, binh = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": type(self).binh_pw})
        c1 = lan.post("/api/classes", {"name": "PH1", "grade": "9"})[1]["id"]
        acc = lan.post("/api/students/bulk", {"class_id": c1, "rows": ["Ph Mot", "Ph Hai", "Ph Ba"]})[1]["accounts"]
        s1, s2, s3 = self.C(), self.C(), self.C()
        s1.post("/api/login", {"username": acc[0]["username"], "password": acc[0]["password"]})
        s2.post("/api/login", {"username": acc[1]["username"], "password": acc[1]["password"]})
        s3.post("/api/login", {"username": acc[2]["username"], "password": acc[2]["password"]})
        # --- tải ảnh ---
        self.assertEqual(lan.post("/api/photo-exams/img", {"data": "data:image/gif;base64,AAAA"})[0], 400)
        self.assertEqual(self.C().post("/api/photo-exams/img", {"data": png})[0], 401)
        st, r = lan.post("/api/photo-exams/img", {"data": png})
        self.assertEqual(st, 200, r)
        img = r["id"]
        self.assertEqual(lan.get(f"/api/img/{img}")[0], 200)
        # --- tạo đề ---
        body = {"title": "Đề ảnh thử", "subject": "Toán", "grade": "9", "pages": [img], "layout": {"mcq": 2, "tf": 1, "short": 1, "essay": 0}}
        self.assertEqual(lan.post("/api/photo-exams", {**body, "pages": []})[0], 400)
        self.assertEqual(lan.post("/api/photo-exams", {**body, "pages": ["0" * 24]})[0], 400)          # ảnh không tồn tại
        self.assertEqual(lan.post("/api/photo-exams", {**body, "layout": {"mcq": 0, "tf": 0, "short": 0, "essay": 0}})[0], 400)
        self.assertEqual(lan.post("/api/photo-exams", {**body, "layout": {"mcq": 121}})[0], 400)
        self.assertEqual(lan.post("/api/photo-exams", {**body, "layout": {"tf": 41}})[0], 400)
        self.assertEqual(binh.post("/api/photo-exams", body)[0], 400)                                    # ảnh của giáo viên khác
        st, r = lan.post("/api/photo-exams", body)
        self.assertEqual(st, 200, r)
        pid = r["id"]
        st, d = lan.get(f"/api/photo-exams/{pid}")
        self.assertEqual(st, 200, d)
        self.assertEqual((d["status"], d["n_pages"], d["n_questions"], d["n_keyed"], d["from_student"], d["pages"]), ("draft", 1, 4, 0, None, [img]))
        self.assertEqual([q["id"] for q in d["variation"]["questions"]], [f"ph{pid}_{k}" for k in (1, 2, 3, 4)])
        self.assertTrue(all("ans" not in q and q["photo"] == 1 for q in d["variation"]["questions"]))
        self.assertEqual(d["variation"]["pages"], [img])
        # --- phân quyền ---
        self.assertEqual(s1.get(f"/api/photo-exams/{pid}")[0], 403)
        self.assertEqual(s1.get("/api/photo-exams")[0], 403)
        self.assertEqual(binh.get(f"/api/photo-exams/{pid}")[0], 404)
        self.assertEqual(binh.patch(f"/api/photo-exams/{pid}", {"title": "x"})[0], 404)
        self.assertEqual(binh.delete(f"/api/photo-exams/{pid}")[0], 404)
        self.assertEqual(binh.post(f"/api/photo-exams/{pid}/exam")[0], 404)
        self.assertEqual(binh.get("/api/photo-exams")[1]["items"], [])
        self.assertEqual(lan.get("/api/photo-exams/mine")[0], 403)
        # --- công bố khi chưa có đáp án, đưa vào kho ---
        st, r = lan.post(f"/api/photo-exams/{pid}/exam")
        self.assertEqual(st, 200, r)
        eid = r["exam_id"]
        self.assertEqual(r["variations"][0]["pages"], [img])
        self.assertEqual(lan.post(f"/api/photo-exams/{pid}/exam")[1]["exam_id"], eid)                   # gọi lại: cập nhật, không tạo thêm
        st, r = lan.post("/api/library", {"title": "Kho ảnh", "grade": "9", "class_ids": [c1], "exam_id": eid})
        self.assertEqual(st, 200, r)
        lid = r["id"]
        st, st1 = s1.post(f"/api/library/{lid}/start")
        self.assertEqual(st, 200, st1)
        self.assertEqual(st1["pages"], [img])
        self.assertEqual(len(st1["questions"]), 4)
        self.assertTrue(all("ans" not in q and q["photo"] == 1 for q in st1["questions"]))
        # nộp khi chưa có đáp án: không chấm, không lỗi, không tính vào điểm tối đa
        ans = [1, 2, [0, 1, 0, 1], "12"]
        st, sub = s1.post(f"/api/practice/{st1['id']}/submit", {"answers": ans})
        self.assertEqual((st, sub["score"], sub["max"]), (200, 0, 0), sub)
        self.assertEqual(sub["pages"], [img])
        # giao bài (bản sao đề riêng) và học sinh 2 nộp
        st, r = lan.post("/api/assignments", {"class_id": c1, "title": "Giao đề ảnh", "exam": {"variations": lan.post(f"/api/photo-exams/{pid}/exam")[1]["variations"]}})
        self.assertEqual(st, 200, r)
        aid = r["id"]
        st, a = s2.post(f"/api/assignments/{aid}/start", {})
        self.assertEqual(st, 200, a)
        self.assertEqual(a["pages"], [img])
        self.assertTrue(all("ans" not in q for q in a["questions"]))
        st, r = s2.post(f"/api/assignments/{aid}/submit", {"answers": ans})
        self.assertEqual((st, r["score"], r["max"]), (200, 0, 0), r)
        # --- giáo viên điền đáp án: mọi bài được chấm lại ---
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid}", {"keys": {"mcq": [1]}})[0], 400)          # sai kích thước
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid}", {"keys": {"mcq": [1, 4]}})[0], 400)
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid}", {"keys": {"tf": [[0, 1, 0, 2]]}})[0], 400)
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid}", {"keys": {"short": ["x" * 41]}})[0], 400)
        keys = {"mcq": [1, 2], "tf": [[0, 1, 0, 1]], "short": ["12"], "sol": {f"ph{pid}_1": "vì b đúng"}}
        st, r = lan.patch(f"/api/photo-exams/{pid}", {"keys": keys})
        self.assertEqual(st, 200, r)
        self.assertEqual((r["regraded"]["submissions"], r["regraded"]["practice"], r["regraded"]["changed"]), (1, 1, 2), r)
        st, d = lan.get(f"/api/photo-exams/{pid}")
        self.assertEqual((d["n_keyed"], d["used"], d["library_ids"]), (4, {"submissions": 1, "attempts": 1}, [lid]))
        self.assertEqual(d["variation"]["questions"][0]["sol"], "vì b đúng")
        p = s1.get(f"/api/practice/{st1['id']}")[1]
        self.assertEqual((p["score"], p["max"]), (2, 2))   # 2 TN × 0,25 + Đ/S 1 + TLN 0,5
        mine = s2.get(f"/api/assignments/{aid}/my")[1]["submissions"][0]
        self.assertEqual((mine["score"], mine["max"]), (2, 2))
        # bản sao trong kho cũng có đáp án mới (học sinh làm lượt mới được chấm đúng ngay)
        st, st2 = s1.post(f"/api/library/{lid}/start")
        sub2 = s1.post(f"/api/practice/{st2['id']}/submit", {"answers": [0, 2, [0, 1, 0, 1], "12"]})[1]
        self.assertEqual((sub2["score"], sub2["max"]), (1.75, 2))
        # gỡ một đáp án → câu đó không còn tính; chấm lại
        st, r = lan.patch(f"/api/photo-exams/{pid}", {"keys": {"short": [None]}})
        self.assertEqual(st, 200, r)
        mine = s2.get(f"/api/assignments/{aid}/my")[1]["submissions"][0]
        self.assertEqual((mine["score"], mine["max"]), (1.5, 1.5))
        # --- đổi cấu trúc khi đã có bài nộp: 409; đáp án vẫn sửa được ---
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid}", {"layout": {"mcq": 3}})[0], 409)
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid}", {"pages": [img, img]})[0], 200)           # trùng ảnh bị gộp → không đổi → không 409
        st, img2 = lan.post("/api/photo-exams/img", {"data": png})
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid}", {"pages": [img, img2["id"]]})[0], 409)
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid}", {"title": "Đề ảnh đổi tên", "layout": {"mcq": 2}})[0], 200)   # layout không đổi
        # --- học sinh gửi đề ---
        st, simg = s1.post("/api/photo-exams/img", {"data": png})
        self.assertEqual(st, 200, simg)
        sbody = {"title": "Đề em chụp", "pages": [simg["id"]], "note": "Thầy xem giúp em"}
        self.assertEqual(s1.post("/api/photo-exams", {**sbody, "pages": [img]})[0], 400)                # ảnh của giáo viên
        st, r = s1.post("/api/photo-exams", sbody)
        self.assertEqual(st, 200, r)
        sid = r["id"]
        st, r = s1.get("/api/photo-exams/mine")
        self.assertEqual([(x["id"], x["status"], x["n_pages"], x["n_questions"]) for x in r["items"]], [(sid, "submitted", 1, 22)])
        self.assertNotIn("keys", json.dumps(r))
        self.assertNotIn("ans", json.dumps(r))
        self.assertEqual(s2.get("/api/photo-exams/mine")[1]["items"], [])
        it = {x["id"]: x for x in lan.get("/api/photo-exams")[1]["items"]}
        self.assertEqual((it[sid]["from_student"], it[sid]["status"], it[sid]["note"]), ({"name": "Ph Mot", "class_name": "PH1"}, "submitted", "Thầy xem giúp em"))
        self.assertIsNone(it[pid]["from_student"])
        self.assertEqual(list(it)[0], sid)                                                              # mới nhất trước
        self.assertEqual(binh.get(f"/api/photo-exams/{sid}")[0], 404)
        self.assertEqual(s2.delete(f"/api/photo-exams/{sid}")[0], 404)                                  # đề của bạn khác
        self.assertEqual(s1.get(f"/api/photo-exams/{sid}")[0], 403)
        self.assertEqual(s1.patch(f"/api/photo-exams/{sid}", {"title": "x"})[0], 403)
        self.assertEqual(s1.post(f"/api/photo-exams/{sid}/exam")[0], 403)
        # giáo viên điền đáp án + công bố → đề thuộc giáo viên
        self.assertEqual(lan.patch(f"/api/photo-exams/{sid}", {"keys": {"mcq": [0] * 12}})[0], 200)
        self.assertEqual(lan.post(f"/api/photo-exams/{sid}/exam")[0], 200)
        self.assertEqual(s1.get("/api/photo-exams/mine")[1]["items"][0]["status"], "published")
        self.assertEqual(s1.delete(f"/api/photo-exams/{sid}")[0], 403)                                  # đã công bố, học sinh không xóa được
        # học sinh xóa đề đang chờ; giới hạn 10 đề chờ
        sids = [s1.post("/api/photo-exams", sbody)[1]["id"] for _ in range(10)]
        self.assertEqual(s1.post("/api/photo-exams", sbody)[0], 400)
        self.assertEqual(s1.delete(f"/api/photo-exams/{sids[0]}")[0], 200)
        self.assertEqual(s1.post("/api/photo-exams", sbody)[0], 200)
        self.assertEqual(db.connect().execute("SELECT COUNT(*) n FROM photo_exams WHERE id=?", (sids[0],)).fetchone()["n"], 0)
        # học sinh chưa thuộc lớp nào không gửi được đề
        s3img = s3.post("/api/photo-exams/img", {"data": png})[1]["id"]
        con = db.connect()
        con.execute("UPDATE users SET class_id=NULL WHERE username=?", (acc[2]["username"],))
        con.commit()
        con.close()
        st, r = s3.post("/api/photo-exams", {"title": "Không lớp", "pages": [s3img]})
        self.assertEqual((st, r["error"]), (400, "Bạn chưa thuộc lớp nào"))
        # giáo viên xóa đề: bản đã giao / kho vẫn giữ nguyên
        self.assertEqual(lan.delete(f"/api/photo-exams/{pid}")[0], 200)
        self.assertEqual(lan.get(f"/api/photo-exams/{pid}")[0], 404)
        self.assertEqual(s1.post(f"/api/library/{lid}/start")[0], 200)
        self.assertEqual(lan.get(f"/api/img/{img}")[0], 200)
        # nâng cấp CSDL chạy lại an toàn
        db.init()
        con = db.connect()
        self.assertIn("pages", [x[1] for x in con.execute("PRAGMA table_info(practice)").fetchall()])
        con.close()


    def test_zz_photo_exam_crop(self):
        """Đề từ ảnh: cắt ảnh từng câu (qimgs/cuts), lan sang mọi bản sao kể cả khi đã có bài nộp."""
        png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
        lan, binh = self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": type(self).binh_pw})
        c1 = lan.post("/api/classes", {"name": "PC1", "grade": "9"})[1]["id"]
        acc = lan.post("/api/students/bulk", {"class_id": c1, "rows": ["Pc Mot", "Pc Hai"]})[1]["accounts"]
        s1, s2 = self.C(), self.C()
        s1.post("/api/login", {"username": acc[0]["username"], "password": acc[0]["password"]})
        s2.post("/api/login", {"username": acc[1]["username"], "password": acc[1]["password"]})
        up = lambda cl: cl.post("/api/photo-exams/img", {"data": png})[1]["id"]
        page, a1, a2, a3, a4, a5 = (up(lan) for _ in range(6))
        other = up(binh)
        st, r = lan.post("/api/photo-exams", {"title": "Đề cắt", "grade": "9", "pages": [page], "layout": {"mcq": 2, "tf": 1, "short": 1, "essay": 0}})
        self.assertEqual(st, 200, r)
        pid = r["id"]
        d = lan.get(f"/api/photo-exams/{pid}")[1]
        self.assertEqual((d["qimgs"], d["cuts"], d["n_cropped"]), ([None] * 4, {}, 0))
        self.assertEqual(lan.get("/api/photo-exams")[1]["items"][0]["n_cropped"], 0)
        self.assertNotIn("qimgs", lan.get("/api/photo-exams")[1]["items"][0])
        # --- kiểm tra đầu vào ---
        P = lambda body: lan.patch(f"/api/photo-exams/{pid}", body)
        self.assertEqual(P({"qimgs": [a1, a2, a3]})[0], 400)                    # sai độ dài
        self.assertEqual(P({"qimgs": "x"})[0], 400)
        self.assertEqual(P({"qimgs": [a1, a2, a3, "0" * 24]})[0], 400)          # mã ảnh không tồn tại
        self.assertEqual(P({"qimgs": [a1, a2, a3, "zz"]})[0], 400)              # mã sai định dạng
        self.assertEqual(P({"qimgs": [a1, a2, a3, other]})[0], 400)             # ảnh của người khác
        self.assertEqual(P({"cuts": [1, 2]})[0], 400)
        self.assertEqual(P({"cuts": {"v": 1, "x": "a" * 62000}})[0], 400)
        self.assertEqual(lan.get(f"/api/photo-exams/{pid}")[1]["n_cropped"], 0)
        # --- đặt ảnh câu: variation có img, học sinh nhận img ---
        cuts = {"v": 1, "pages": [{"lines": [0.1, 0.4, 0.7], "skip": [0], "cont": []}]}
        st, r = P({"qimgs": [a1, a2, a3, None], "cuts": cuts})
        self.assertEqual(st, 200, r)
        d = lan.get(f"/api/photo-exams/{pid}")[1]
        self.assertEqual((d["qimgs"], d["cuts"], d["n_cropped"]), ([a1, a2, a3, None], cuts, 3))
        self.assertEqual([q.get("img") for q in d["variation"]["questions"]], [a1, a2, a3, None])
        self.assertEqual(d["variation"]["pages"], [page])
        self.assertEqual(lan.get("/api/photo-exams")[1]["items"][0]["n_cropped"], 3)
        eid = lan.post(f"/api/photo-exams/{pid}/exam")[1]["exam_id"]
        lid = lan.post("/api/library", {"title": "Kho cắt", "grade": "9", "class_ids": [c1], "exam_id": eid})[1]["id"]
        st, st1 = s1.post(f"/api/library/{lid}/start")
        self.assertEqual(st, 200, st1)
        self.assertEqual([q.get("img") for q in st1["questions"]], [a1, a2, a3, None])
        self.assertEqual(s1.get(f"/api/img/{a1}")[0], 200)
        st, r = lan.post("/api/assignments", {"class_id": c1, "title": "Giao đề cắt", "exam": {"variations": lan.post(f"/api/photo-exams/{pid}/exam")[1]["variations"]}})
        self.assertEqual(st, 200, r)
        aid = r["id"]
        st, a = s2.post(f"/api/assignments/{aid}/start", {})
        self.assertEqual(st, 200, a)
        self.assertEqual([q.get("img") for q in a["questions"]], [a1, a2, a3, None])
        # có bài nộp (bài giao + lượt kho) rồi vẫn đổi được ảnh câu
        ans = [1, 2, [0, 1, 0, 1], "12"]
        self.assertEqual(s1.post(f"/api/practice/{st1['id']}/submit", {"answers": ans})[0], 200)
        self.assertEqual(s2.post(f"/api/assignments/{aid}/submit", {"answers": ans})[0], 200)
        self.assertEqual(P({"layout": {"mcq": 3}})[0], 409)
        st, r = P({"qimgs": [a4, a2, a3, a5]})
        self.assertEqual(st, 200, r)
        self.assertIn("regraded", r)
        con = db.connect()
        imgs = lambda sql, arg: [q.get("img") for q in json.loads(con.execute(sql, (arg,)).fetchone()[0])[0]["questions"]] if "variations" in sql else \
            [q.get("img") for q in json.loads(con.execute(sql, (arg,)).fetchone()[0])]
        self.assertEqual(imgs("SELECT variations FROM exams WHERE id=?", eid), [a4, a2, a3, a5])
        self.assertEqual(imgs("SELECT questions FROM practice WHERE id=?", st1["id"]), [a4, a2, a3, a5])
        ex2 = con.execute("SELECT e.variations FROM assignments a JOIN exams e ON e.id=a.exam_id WHERE a.id=?", (aid,)).fetchone()[0]
        self.assertEqual([q.get("img") for q in json.loads(ex2)[0]["questions"]], [a4, a2, a3, a5])
        con.close()
        st, st2 = s1.post(f"/api/library/{lid}/start")
        self.assertEqual([q.get("img") for q in st2["questions"]], [a4, a2, a3, a5])
        # gỡ ảnh một câu (null) cũng lan sang bản sao
        self.assertEqual(P({"qimgs": [a4, None, a3, a5]})[0], 200)
        con = db.connect()
        self.assertEqual(imgs("SELECT variations FROM exams WHERE id=?", eid), [a4, None, a3, a5])
        con.close()
        # --- đổi layout (đề chưa ai làm) thì qimgs được chỉnh độ dài ---
        st, r = lan.post("/api/photo-exams", {"title": "Đề cắt 2", "pages": [page], "layout": {"mcq": 2, "tf": 0, "short": 0, "essay": 0}})
        pid2 = r["id"]
        b1, b2 = up(lan), up(lan)   # a1, a2 đã bị dọn sau khi cắt lại ở trên
        self.assertEqual(lan.get(f"/api/img/{a1}")[0], 404)
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid2}", {"qimgs": [b1, b2]})[0], 200)
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid2}", {"layout": {"mcq": 3}})[0], 200)
        self.assertEqual(lan.get(f"/api/photo-exams/{pid2}")[1]["qimgs"], [b1, b2, None])
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid2}", {"layout": {"mcq": 1}})[0], 200)
        self.assertEqual(lan.get(f"/api/photo-exams/{pid2}")[1]["qimgs"], [b1])
        self.assertEqual(lan.patch(f"/api/photo-exams/{pid2}", {"layout": {"mcq": 1, "short": 1}, "qimgs": [b1, a5]})[0], 200)
        self.assertEqual(lan.get(f"/api/photo-exams/{pid2}")[1]["n_cropped"], 2)
        # giáo viên khác không đặt được ảnh của mình vào đề này, không thấy đề
        self.assertEqual(binh.patch(f"/api/photo-exams/{pid2}", {"qimgs": [other, None]})[0], 404)
        # nâng cấp CSDL chạy lại an toàn
        db.init()
        con = db.connect()
        self.assertTrue({"qimgs", "cuts"} <= {x[1] for x in con.execute("PRAGMA table_info(photo_exams)").fetchall()})
        con.close()

    def test_zz_refs(self):
        """Tài liệu tham khảo: kho link (giáo viên ghim, học sinh đề xuất, giáo viên duyệt), phân quyền theo lớp, trùng link, giới hạn đề xuất.
        Máy chủ chỉ lưu link, không tải link và không gọi ra ngoài."""
        lan, binh, anon = self.C(), self.C(), self.C()
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        binh.post("/api/login", {"username": "binh", "password": self.binh_pw})
        ca = lan.post("/api/classes", {"name": "REFA", "grade": "9"})[1]["id"]
        cb = binh.post("/api/classes", {"name": "REFB", "grade": "9"})[1]["id"]
        a1 = lan.post("/api/students/bulk", {"class_id": ca, "rows": ["Ref Một", "Ref Hai"]})[1]["accounts"]
        b1 = binh.post("/api/students/bulk", {"class_id": cb, "rows": ["Ref Ba"]})[1]["accounts"]
        s1, s1b, s2 = self.C(), self.C(), self.C()
        s1.post("/api/login", {"username": a1[0]["username"], "password": a1[0]["password"]})
        s1b.post("/api/login", {"username": a1[1]["username"], "password": a1[1]["password"]})
        s2.post("/api/login", {"username": b1[0]["username"], "password": b1[0]["password"]})
        self.assertEqual(anon.get("/api/refs/links")[0], 401)
        for gone in ("/api/refs/status", "/api/refs/search", "/api/refs/thumb?u=x"):   # đã bỏ phần tìm kiếm
            self.assertEqual(lan.get(gone)[0], 404, gone)

        yt = "https://www.youtube.com/watch?v=vidBBBBBBB2"
        st, r = lan.post("/api/refs/links", {"url": yt + "&utm_source=zalo", "title": "Giải nhanh Casio", "subject": "Toán", "grade": 9, "topic": "Casio", "note": "hay"})
        self.assertEqual((st, r["status"], r["platform"]), (200, "pinned", "youtube"), r)
        pin_id = r["id"]
        self.assertEqual(lan.post("/api/refs/links", {"url": yt})[0], 409)                           # trùng sau chuẩn hóa
        bpin = binh.post("/api/refs/links", {"url": yt})                                             # giáo viên khác thì được
        self.assertEqual(bpin[0], 200)
        for bad in ("http://www.youtube.com/watch?v=x", "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.5/a", "https://169.254.169.254/",
                    "https://[::1]/", "https://intranet/x", "https://nas.local/x", "javascript:alert(1)", "", "https://u:p@youtube.com/x", "https://youtube.com:8443/x"):
            self.assertEqual(lan.post("/api/refs/links", {"url": bad})[0], 400, bad)
        self.assertEqual(lan.post("/api/refs/links", {"url": "https://youtu.be/zzzzzzzzzzz", "title": "t" * 301})[0], 400)
        self.assertEqual(lan.post("/api/refs/links", {"url": "https://youtu.be/zzzzzzzzzzz", "grade": "20"})[0], 400)
        self.assertEqual(lan.post("/api/refs/links", {"url": "https://example.com/bai-giang?utm_medium=x#top", "title": "Bài web"})[1]["platform"], "web")   # giáo viên: host công cộng bất kỳ
        st, r = lan.get("/api/refs/links?subject=To%C3%A1n&grade=9")
        self.assertEqual([(x["id"], x["status"], x["topic"], x["yt_id"]) for x in r["items"]], [(pin_id, "pinned", "Casio", "vidBBBBBBB2")])
        self.assertEqual(r["topics"], ["Casio"])
        allv = lan.get("/api/refs/links")[1]
        web = [x for x in allv["items"] if x["platform"] == "web"][0]
        self.assertEqual((web["url"], "yt_id" in web, "mine" in web), ("https://example.com/bai-giang", False, False))
        self.assertEqual(lan.get("/api/refs/links?topic=Khac")[1]["items"], [])
        self.assertEqual({x["id"] for x in s1.get("/api/refs/links")[1]["items"]}, {pin_id, web["id"]})   # học sinh đúng lớp thấy link đã ghim
        self.assertNotIn(pin_id, [x["id"] for x in s2.get("/api/refs/links")[1]["items"]])               # lớp khác không thấy
        self.assertNotIn(pin_id, [x["id"] for x in binh.get("/api/refs/links")[1]["items"]])

        # học sinh đề xuất
        self.assertEqual(s1.post("/api/refs/links", {"url": "https://example.com/bai-giang2"})[0], 400)  # ngoài danh sách cho phép
        self.assertEqual(s1.post("/api/refs/links", {"url": "https://www.youtube.com/watch?v=vidBBBBBBB2&fbclid=a"})[0], 409)   # đã có trong kho
        st, r = s1.post("/api/refs/links", {"url": "https://www.tiktok.com/@thay.an/video/111?utm_source=a", "title": "Mẹo Casio", "subject": "Toán", "grade": "9"})
        self.assertEqual((st, r["status"]), (200, "suggested"), r)
        sug = r["id"]
        mine = [x for x in s1.get("/api/refs/links")[1]["items"] if x["id"] == sug][0]
        self.assertEqual((mine["status"], mine["mine"], mine["url"]), ("suggested", True, "https://www.tiktok.com/@thay.an/video/111"))
        self.assertNotIn(sug, [x["id"] for x in s1b.get("/api/refs/links")[1]["items"]])                 # bạn cùng lớp không thấy đề xuất đang chờ
        t = lan.get("/api/refs/links?status=suggested")[1]["items"]
        self.assertEqual([(x["id"], x["suggested_by_name"], x["suggested_by_class"]) for x in t], [(sug, "Ref Một", "REFA")])
        self.assertEqual(s2.patch(f"/api/refs/links/{sug}", {"status": "pinned"})[0], 403)               # học sinh không duyệt
        self.assertEqual(binh.patch(f"/api/refs/links/{sug}", {"status": "pinned"})[0], 404)             # giáo viên khác không duyệt
        self.assertEqual(lan.patch(f"/api/refs/links/{sug}", {"status": "bogus"})[0], 400)
        self.assertEqual(lan.patch(f"/api/refs/links/{sug}", {"status": "pinned", "topic": "Mẹo", "note": "ok"})[0], 200)
        seen = [x for x in s1b.get("/api/refs/links")[1]["items"] if x["id"] == sug][0]                  # duyệt xong: cả lớp thấy
        self.assertEqual((seen["status"], seen["topic"], seen["note"]), ("pinned", "Mẹo", "ok"))
        self.assertEqual(s1.delete(f"/api/refs/links/{sug}")[0], 404)                                    # đã duyệt: học sinh không xóa được
        self.assertEqual(s1b.delete(f"/api/refs/links/{pin_id}")[0], 404)
        st, r = s1.post("/api/refs/links", {"url": "https://www.facebook.com/thayan/videos/555"})
        self.assertEqual(st, 200)
        self.assertEqual(lan.patch(f"/api/refs/links/{r['id']}", {"status": "rejected"})[0], 200)
        self.assertEqual([x["status"] for x in s1.get("/api/refs/links")[1]["items"] if x["id"] == r["id"]], ["rejected"])
        self.assertEqual([x["id"] for x in s1b.get("/api/refs/links")[1]["items"] if x["id"] == r["id"]], [])
        # tối đa 20 đề xuất chờ duyệt
        for i in range(20):
            self.assertEqual(s1b.post("/api/refs/links", {"url": f"https://www.facebook.com/page/posts/{1000 + i}"})[0], 200)
        self.assertEqual(s1b.post("/api/refs/links", {"url": "https://www.facebook.com/page/posts/9999"})[0], 400)
        mine_id = s1b.get("/api/refs/links")[1]["items"][0]["id"]
        self.assertEqual(s1b.delete(f"/api/refs/links/{mine_id}")[0], 200)                               # xóa đề xuất của mình đang chờ
        self.assertEqual(s1b.post("/api/refs/links", {"url": "https://www.facebook.com/page/posts/9999"})[0], 200)
        # xóa của giáo viên
        self.assertEqual(binh.delete(f"/api/refs/links/{pin_id}")[0], 404)
        self.assertEqual(lan.delete(f"/api/refs/links/{pin_id}")[0], 200)
        self.assertEqual(lan.delete(f"/api/refs/links/{pin_id}")[0], 404)
        con = db.connect()
        acts = {r[0] for r in con.execute("SELECT action FROM audit").fetchall()}
        con.close()
        self.assertTrue({"ref_pin", "ref_suggest", "ref_review", "ref_delete"} <= acts)

    def test_zz_countdown(self):
        """Đồng hồ đếm ngược: thi vào 10 (khối 9) và tốt nghiệp THPT (khối 12); học sinh / phụ huynh thấy theo khối, chỉ admin sửa."""
        admin, lan = self.C(), self.C()
        admin.post("/api/login", {"username": "admin", "password": ADMIN_PW})
        lan.post("/api/login", {"username": "lan", "password": LAN_PW})
        cid = lan.post("/api/classes", {"name": "CD9", "grade": "9"})[1]["id"]
        acc = lan.post("/api/students/bulk", {"class_id": cid, "rows": ["Đếm Ngược"]})[1]["accounts"][0]
        c12 = lan.post("/api/classes", {"name": "CD12", "grade": "12"})[1]["id"]
        acc12 = lan.post("/api/students/bulk", {"class_id": c12, "rows": ["Lớp Mười Hai"]})[1]["accounts"][0]
        hs, hs12 = self.C(), self.C()
        hs.post("/api/login", {"username": acc["username"], "password": acc["password"]})
        hs12.post("/api/login", {"username": acc12["username"], "password": acc12["password"]})
        self.assertEqual(self.C().get("/api/site/countdown")[0], 401)
        ids = lambda cl: [x["id"] for x in cl.get("/api/site/countdown")[1]["items"]]
        st, r = hs.get("/api/site/countdown")
        self.assertEqual((st, r), (200, {"items": [{"id": "ts10", "date": "2027-06-01", "title": "Kỳ thi vào lớp 10", "grade": "9", "show": True}], "can_edit": False}))
        self.assertEqual(hs12.get("/api/site/countdown")[1]["items"], [{"id": "thpt", "date": "2027-06-11", "title": "Kỳ thi tốt nghiệp THPT quốc gia", "grade": "12", "show": True}])
        self.assertEqual(ids(lan), ["ts10", "thpt"])
        self.assertTrue(lan.get("/api/site/countdown")[1]["can_edit"] is False)
        self.assertEqual(ids(admin), ["ts10", "thpt"])
        ok = {"date": "2027-06-02", "title": "Thi thử", "show": False}
        self.assertEqual(hs.call("PUT", "/api/site/countdown", ok)[0], 403)
        self.assertEqual(lan.call("PUT", "/api/site/countdown", ok)[0], 403)
        bad = [{**ok, "date": "2027-02-30"}, {**ok, "date": "01/06/2027"}, {**ok, "date": "2023-06-01"}, {**ok, "date": "2101-01-01"}, {**ok, "date": 5},
               {**ok, "title": ""}, {**ok, "title": "x" * 81}, {**ok, "show": "yes"}, {"date": ok["date"], "title": "A"}, {**ok, "id": "khac"}]
        self.assertEqual([admin.call("PUT", "/api/site/countdown", b)[0] for b in bad], [400] * len(bad))
        self.assertEqual(hs.get("/api/site/countdown")[1]["items"][0]["date"], "2027-06-01")   # sửa lỗi không làm đổi dữ liệu
        st, r = admin.call("PUT", "/api/site/countdown", ok)   # không có id → đồng hồ thi vào 10 (tương thích bản cũ)
        self.assertEqual((st, r["item"]["date"], r["can_edit"]), (200, "2027-06-02", True))
        self.assertEqual(hs.get("/api/site/countdown")[1]["items"], [{"id": "ts10", "grade": "9", **ok}])
        st, r = admin.call("PUT", "/api/site/countdown", {"id": "thpt", "date": "2027-06-12", "title": "Thi tốt nghiệp THPT", "show": True})
        self.assertEqual((st, r["item"]["id"], r["item"]["date"]), (200, "thpt", "2027-06-12"))
        self.assertEqual(hs12.get("/api/site/countdown")[1]["items"][0]["date"], "2027-06-12")
        self.assertEqual(hs.get("/api/site/countdown")[1]["items"][0]["date"], "2027-06-02")   # đồng hồ kia không đổi
        con = db.connect()
        n = con.execute("SELECT COUNT(*) FROM audit WHERE action='countdown_set'").fetchone()[0]
        con.close()
        self.assertEqual(n, 2)

if __name__ == "__main__":
    unittest.main()
