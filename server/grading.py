"""Chấm điểm phía server (học sinh không bao giờ nhận được đáp án trước khi nộp bài)."""
import re

TFG_SCORE = [0, 0.1, 0.25, 0.5, 1]   # đúng 0/1/2/3/4 ý của câu đúng-sai 4 ý

# ---- Tự luyện tập: điểm và thời gian theo từng dạng câu ----
# Điểm tối đa mỗi câu: trắc nghiệm 4 phương án 0,25; đúng/sai 1 (đúng 1 ý 0,1 · 2 ý 0,25 · 3 ý 0,5 · 4 ý 1); trả lời ngắn 1.
# Thời gian làm mỗi câu (phút): trắc nghiệm 2, đúng/sai 7, trả lời ngắn 8.
PRACTICE_POINTS = {"mcq": 0.25, "tf": 1.0, "short": 0.5}
# Biểu điểm theo dạng câu cho bài giao / kho đề (giống tự luyện): áp dụng khi đề trộn từ 2 dạng chấm tự động trở lên
# và câu không có điểm riêng (pts). Đề chỉ một dạng câu giữ cách tính "mỗi câu như nhau" (thang 10 không đổi).
TYPE_POINTS = PRACTICE_POINTS
PRACTICE_MINUTES = {"mcq": 2, "tf": 7, "short": 8}
LEVELS = (1, 2, 3, 4)   # 1 nhận biết · 2 thông hiểu · 3 vận dụng · 4 vận dụng cao


def has_key(q: dict) -> bool:
    """Câu có đáp án để chấm tự động."""
    t = q.get("t")
    if t == "essay":
        return False
    ans = q.get("ans")
    if isinstance(q.get("sts"), list):
        return isinstance(ans, list) and len(ans) == len(q["sts"]) and all(v in (0, 1) for v in ans)
    if t == "short":
        return ans is not None and str(ans).strip() != ""
    opts = q.get("opts") or []
    return isinstance(ans, int) and not isinstance(ans, bool) and 0 <= ans < len(opts)


def _norm(s) -> str:
    s = str(s).strip().lower().replace("−", "-").replace(" ", "")
    s = s.replace(",", ".").rstrip("%")   # "22,5%" và "22,5" là cùng đáp án
    return s[:-1] if s.endswith(".") else s


def _num(s):
    """Số thực của chuỗi đã chuẩn hóa; hiểu cả phân số đơn giản "p/q" (1/2 = 0,5)."""
    if "/" in s:
        a, _, b = s.partition("/")
        d = float(b)
        return float(a) / d if d else None
    return float(s)


def same_short(given, key) -> bool:
    x, y = _norm(given), _norm(key)
    if x == y:
        return True
    try:
        nx, ny = _num(x), _num(y)
        return x != "" and y != "" and nx is not None and ny is not None and abs(nx - ny) < 1e-9
    except ValueError:
        return False


# ---------- thang điểm của đề (pts) và câu tự luận có đáp số từng ý (parts) ----------
def valid_pts(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and 0 < v <= 100


def weight(q: dict) -> float:
    """Trọng số điểm của câu: pts của đề nếu hợp lệ, không thì 1 (đề cũ)."""
    v = q.get("pts")
    return v if valid_pts(v) else 1


def type_scaled(questions: list) -> bool:
    """Đề có từ 2 dạng câu chấm tự động (trắc nghiệm, đúng/sai, trả lời ngắn) → chấm theo biểu điểm từng dạng (TYPE_POINTS)."""
    return len({practice_type(q) for q in questions if practice_type(q) in TYPE_POINTS}) >= 2


def is_weighted(questions: list) -> bool:
    """Đề tính điểm thật (có thang điểm, có ý tự luận chấm tự động, hoặc trộn nhiều dạng câu) → giao diện hiện điểm chứ không phải số câu đúng."""
    return type_scaled(questions) or any(valid_pts(q.get("pts")) or any(p["ans"] for p in essay_parts(q)) for q in questions)


def essay_parts(q: dict) -> list:
    """Các ý của câu tự luận: [{"k", "ans" ("" = chấm tay), "pts"}]; ý thiếu pts chia đều phần điểm còn lại của câu (không ý nào ghi pts → điểm câu / số ý)."""
    raw = q.get("parts")
    if q.get("t") != "essay" or not isinstance(raw, list):
        return []
    raw = [p for p in raw if isinstance(p, dict)]
    given = [p["pts"] if isinstance(p.get("pts"), (int, float)) and not isinstance(p.get("pts"), bool) and 0 <= p["pts"] <= 100 else None for p in raw]
    missing = given.count(None)
    rest = max(0, weight(q) - sum(x for x in given if x is not None)) / missing if missing else 0
    out = []
    for p, pts in zip(raw, given):
        pts = rest if pts is None else pts
        out.append({"k": str(p.get("k") or ""), "ans": str(p.get("ans") or "").strip(), "pts": pts})
    return out


def same_values(given, key) -> bool:
    """So đáp số của một ý: nhiều giá trị ngăn bằng ";" không kể thứ tự, mỗi giá trị so bằng same_short."""
    if not isinstance(given, str):
        return False
    got = [x for x in given.split(";") if x.strip()]
    want = [x for x in str(key).split(";") if x.strip()]
    if not want or len(got) != len(want):
        return False
    for k in want:
        hit = next((i for i, g in enumerate(got) if same_short(g, k)), None)
        if hit is None:
            return False
        got.pop(hit)
    return True


def grade_essay_auto(q: dict, given):
    """Chấm các ý có đáp số; None nếu câu không có ý nào chấm tự động."""
    parts = essay_parts(q)
    auto = [p for p in parts if p["ans"]]
    if not auto:
        return None
    mine = given.get("parts") if isinstance(given, dict) else None
    mine = mine if isinstance(mine, dict) else {}
    w = weight(q)
    right = {p["k"]: same_values(mine.get(p["k"]), p["ans"]) for p in auto}
    got = sum(p["pts"] for p in auto if right[p["k"]])
    return {"pts": round(min(got, w), 4), "max": round(min(sum(p["pts"] for p in auto), w), 4), "all": len(auto) == len(parts), "parts": right}


def totals(details: list, manual: dict | None = None):
    """(điểm, điểm tối đa) của một bài từ chi tiết từng câu và điểm chấm tay {số câu: phân số 0..1}.
    Dùng chung cho lúc nộp bài và lúc chấm lại. Phần tự luận chưa được chấm chưa tính vào điểm tối đa."""
    manual = manual or {}
    total, mx, weighted = 0.0, 0.0, False
    for i, d in enumerate(details):
        w = d["w"] if valid_pts(d.get("w")) else 1
        auto = d.get("auto")
        weighted = weighted or "w" in d or bool(auto)
        if d.get("score") is not None:
            total += d["score"] * w
            mx += w
        elif i in manual:
            total += manual[i] * w
            mx += w
        elif auto:
            total += auto["pts"]
            mx += w if auto["all"] else auto["max"]
    nd = 4 if weighted else 2   # đề cũ giữ cách làm tròn cũ
    mx = round(mx, 4)
    return round(total, nd), int(mx) if mx == int(mx) else mx


def grade_question(q: dict, given):
    """Trả về điểm của một câu trong [0, 1]; None nếu câu không chấm tự động."""
    if not has_key(q):
        return None
    if isinstance(q.get("sts"), list):
        if not isinstance(given, list):
            return 0
        right = sum(1 for i, k in enumerate(q["ans"]) if i < len(given) and given[i] == k)
        return TFG_SCORE[min(right, 4)]
    if q.get("t") == "short":
        return 1 if given not in (None, "") and same_short(given, q["ans"]) else 0
    return 1 if isinstance(given, int) and not isinstance(given, bool) and given == q["ans"] else 0


def grade(questions: list, answers: list, reveal: bool):
    """Chấm cả đề. Trả về (điểm, điểm tối đa, chi tiết từng câu)."""
    details, scaled = [], type_scaled(questions)
    for i, q in enumerate(questions):
        given = answers[i] if i < len(answers) else None
        d = {"i": i, "t": q.get("t"), "score": grade_question(q, given), "given": given}
        if valid_pts(q.get("pts")):
            d["w"] = q["pts"]
        elif scaled and practice_type(q) in TYPE_POINTS:
            d["w"] = TYPE_POINTS[practice_type(q)]
        auto = grade_essay_auto(q, given)
        if auto:
            d["auto"] = auto
        details.append(d)
    total, mx = totals(details)
    if reveal:
        details = reveal_details(questions, details)
    return total, mx, details


def practice_type(q: dict):
    return "tf" if isinstance(q.get("sts"), list) else q.get("t")


def question_level(q: dict) -> int:
    """Mức độ 1–4 của câu (nhận biết / thông hiểu / vận dụng / vận dụng cao; mức cao hơn gộp vào vận dụng cao; chưa gắn mức thì coi là thông hiểu)."""
    try:
        lv = int(q.get("lv"))
    except (TypeError, ValueError):
        return 2
    return min(max(lv, 1), 4)


def grade_points(questions: list, answers: list, reveal: bool):
    """Chấm bài tự luyện theo thang điểm của từng dạng. Trả về (điểm đạt, điểm tối đa, chi tiết từng câu).
    Mỗi chi tiết giữ `score` ∈ [0,1] (tỉ lệ đúng) và thêm `pts`/`max_pts` (điểm thật của câu)."""
    total, mx, details = 0.0, 0.0, []
    for i, q in enumerate(questions):
        given = answers[i] if i < len(answers) else None
        sc = grade_question(q, given)
        w = PRACTICE_POINTS.get(practice_type(q))
        d = {"i": i, "t": q.get("t"), "score": sc, "given": given}
        if sc is not None and w:
            d["pts"], d["max_pts"] = round(sc * w, 4), w
            total += sc * w
            mx += w
        details.append(d)
    if reveal:
        details = reveal_details(questions, details)
    return round(total, 2), round(mx, 2), details


def reveal_details(questions: list, details: list, manual: dict | None = None) -> list:
    """Gắn đáp án đúng, lời giải (chữ và ảnh cắt từ đề) và điểm giáo viên chấm tay vào chi tiết từng câu."""
    out = []
    for i, q in enumerate(questions):
        d = dict(details[i]) if i < len(details) and isinstance(details[i], dict) else {"i": i, "t": q.get("t"), "score": None, "given": None}
        d["key"] = q.get("ans")
        d["sol"] = q.get("sol", "")
        parts = essay_parts(q)
        if parts:
            d["parts_key"] = {p["k"]: p["ans"] for p in parts if p["ans"]}
        if q.get("solImg"):
            d["solImg"] = q["solImg"]
        if q.get("solBad"):
            d["solBad"] = True   # lời giải dạng chữ bị vỡ công thức khi đọc PDF → giao diện không hiện
        if manual and i in manual:
            d["manual"] = manual[i]
        out.append(d)
    return out


def hide_details(details: list, manual: dict | None = None) -> list:
    """Chi tiết từng câu khi chưa được xem đáp án: chỉ còn bài làm và đúng/sai."""
    out = []
    for i, d in enumerate(details):
        d = {k: v for k, v in d.items() if k not in ("key", "sol", "solImg", "solBad", "parts_key")}
        if manual and i in manual:
            d["manual"] = manual[i]
        out.append(d)
    return out


def sanitize_question(q: dict) -> dict:
    """Bản câu hỏi gửi cho học sinh: bỏ đáp án và lời giải."""
    keep = ("t", "lv", "q", "opts", "sts", "img", "photo")
    out = {k: q[k] for k in keep if k in q}
    if valid_pts(q.get("pts")):
        out["pts"] = q["pts"]
    parts = essay_parts(q)
    if parts:
        out["parts"] = [{"k": p["k"], "auto": bool(p["ans"]), "pts": round(p["pts"], 4)} for p in parts]
    return out
