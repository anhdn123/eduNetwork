"""SQLite: schema và tiện ích kết nối."""
import os
import sqlite3
import time

def _default_data_dir():
    """Mặc định: thư mục data/ cạnh mã nguồn. Nếu mã nguồn nằm trong OneDrive thì lưu ở %LOCALAPPDATA%
    (SQLite trong thư mục đồng bộ đám mây dễ bị khóa/hỏng, và dữ liệu học sinh không nên tự đẩy lên đám mây)."""
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if "onedrive" in root.lower() and os.environ.get("LOCALAPPDATA"):
        return os.path.join(os.environ["LOCALAPPDATA"], "LearningByAI", "data")
    return os.path.join(root, "data")


DATA_DIR = os.environ.get("LBAI_DATA") or _default_data_dir()
DB_PATH = os.path.join(DATA_DIR, "lbai.db")
UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','teacher','student','parent')),
  pw TEXT NOT NULL,
  class_id INTEGER,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 0,
  bio TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  last_login INTEGER
);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS classes(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  grade TEXT NOT NULL DEFAULT '',
  owner_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS parent_links(
  parent_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  PRIMARY KEY(parent_id, student_id)
);
CREATE TABLE IF NOT EXISTS bank(
  owner_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  grade TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  t TEXT NOT NULL DEFAULT '',
  src TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  seq INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id, id)
);
CREATE TABLE IF NOT EXISTS images(
  id TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS exams(
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  grade TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  variations TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS assignments(
  id INTEGER PRIMARY KEY,
  exam_id INTEGER NOT NULL,
  owner_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  dist_mode TEXT NOT NULL DEFAULT 'alt',
  due_at INTEGER,
  duration_min INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 1,
  show_result INTEGER NOT NULL DEFAULT 1,
  count_bonus INTEGER NOT NULL DEFAULT 1,        -- 1: bài này được cộng điểm thưởng khi học sinh đạt mức thưởng; 0: không cộng
  count_penalty INTEGER NOT NULL DEFAULT 1,      -- 1: bài này bị trừ điểm khi quá hạn mà học sinh chưa nộp; 0: không trừ
  closed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS assignment_students(
  assignment_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  variation INTEGER,
  PRIMARY KEY(assignment_id, student_id)
);
CREATE TABLE IF NOT EXISTS submissions(
  id INTEGER PRIMARY KEY,
  assignment_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  variation INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  answers TEXT,
  score REAL,
  max_score INTEGER,
  details TEXT,
  late INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  submitted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sub_as ON submissions(assignment_id, student_id);
CREATE TABLE IF NOT EXISTS essay_grades(
  submission_id INTEGER NOT NULL,
  qi INTEGER NOT NULL,
  score REAL NOT NULL,
  graded_by INTEGER,
  graded_at INTEGER NOT NULL,
  PRIMARY KEY(submission_id, qi)
);
CREATE TABLE IF NOT EXISTS files(
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS posts(
  id INTEGER PRIMARY KEY,
  author_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'Bài viết',
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'Công khai',
  file_id INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS post_shares(              -- bài đăng "Riêng tư" chia sẻ cho lớp hoặc người cụ thể
  post_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('class','user')),
  target_id INTEGER NOT NULL,
  PRIMARY KEY(post_id, kind, target_id)
);
CREATE TABLE IF NOT EXISTS post_files(               -- nhiều ảnh / tệp đính kèm của một bài đăng (theo thứ tự hiển thị)
  post_id INTEGER NOT NULL,
  file_id INTEGER NOT NULL,
  ord INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(post_id, file_id)
);
CREATE INDEX IF NOT EXISTS idx_post_files_file ON post_files(file_id);
CREATE TABLE IF NOT EXISTS post_likes(post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(post_id, user_id));
CREATE TABLE IF NOT EXISTS post_saves(post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(post_id, user_id));
CREATE TABLE IF NOT EXISTS comments(
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS follows(user_id INTEGER NOT NULL, target_id INTEGER NOT NULL, PRIMARY KEY(user_id, target_id));
CREATE TABLE IF NOT EXISTS practice_topics(
  class_id INTEGER NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  grade TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(class_id, subject, grade, topic)
);
CREATE TABLE IF NOT EXISTS practice(
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  topics TEXT NOT NULL DEFAULT '[]',
  questions TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 0,
  answers TEXT,
  score REAL,
  max_score INTEGER,
  details TEXT,
  started_at INTEGER NOT NULL,
  submitted_at INTEGER,
  scheme INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_practice_st ON practice(student_id, submitted_at);
CREATE TABLE IF NOT EXISTS library(            -- kho đề: đề cố định giáo viên mở cho lớp tự luyện
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL,
  exam_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  grade TEXT NOT NULL DEFAULT '',
  section TEXT NOT NULL DEFAULT '',
  duration_min INTEGER NOT NULL DEFAULT 0,
  open_at INTEGER, close_at INTEGER,
  show_answers INTEGER NOT NULL DEFAULT 1,
  leaderboard INTEGER NOT NULL DEFAULT 1,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS library_classes(lib_id INTEGER NOT NULL, class_id INTEGER NOT NULL, PRIMARY KEY(lib_id, class_id));
CREATE TABLE IF NOT EXISTS photo_exams(          -- đề chụp ảnh: trang ảnh + phiếu trả lời; giáo viên điền đáp án rồi công bố
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL,                     -- giáo viên chủ đề (đề học sinh gửi: giáo viên chủ lớp của học sinh)
  created_by INTEGER NOT NULL,                   -- người chụp (giáo viên hoặc học sinh)
  title TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  grade TEXT NOT NULL DEFAULT '',
  pages TEXT NOT NULL DEFAULT '[]',              -- JSON: mã ảnh (bảng images) theo thứ tự trang
  layout TEXT NOT NULL,                          -- JSON {"mcq":12,"tf":4,"short":6,"essay":0}
  keys TEXT NOT NULL DEFAULT '{}',               -- JSON {"mcq":[0..3|null], "tf":[[0|1|null x4]], "short":["..."|null], "sol":{"<qid>":"lời giải"}}
  qimgs TEXT NOT NULL DEFAULT '[]',              -- JSON: mã ảnh cắt riêng từng câu (null = chưa cắt), thứ tự mcq → tf → short → essay
  cuts TEXT NOT NULL DEFAULT '{}',               -- JSON: các đường cắt để mở lại trình cắt (máy chủ không diễn giải)
  note TEXT NOT NULL DEFAULT '',
  exam_id INTEGER,                               -- dòng exams đã dựng (khi công bố / đưa vào kho)
  status TEXT NOT NULL DEFAULT 'draft',          -- draft | submitted (học sinh gửi, chờ giáo viên) | published
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photo_owner ON photo_exams(owner_id, id);
CREATE TABLE IF NOT EXISTS mistake_marks(      -- học sinh đánh dấu "đã hiểu" một câu trong sổ câu sai
  student_id INTEGER NOT NULL,
  qkey TEXT NOT NULL,
  resolved_at INTEGER NOT NULL,
  PRIMARY KEY(student_id, qkey)
);
CREATE TABLE IF NOT EXISTS bonus_config(
  class_id INTEGER PRIMARY KEY,
  mcq INTEGER NOT NULL DEFAULT 10,
  tf INTEGER NOT NULL DEFAULT 40,
  short INTEGER NOT NULL DEFAULT 50,
  updated_by INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bonus_log(
  practice_id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL,
  class_id INTEGER,
  month TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  n_mcq INTEGER NOT NULL DEFAULT 0,
  n_tf INTEGER NOT NULL DEFAULT 0,
  n_short INTEGER NOT NULL DEFAULT 0,
  n_repeat INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bonus_month ON bonus_log(month, student_id);
CREATE TABLE IF NOT EXISTS bonus_q(
  student_id INTEGER NOT NULL,
  month TEXT NOT NULL,
  qid TEXT NOT NULL,
  PRIMARY KEY(student_id, month, qid)
);
CREATE TABLE IF NOT EXISTS point_adjust(           -- giáo viên điều chỉnh điểm của học sinh (cộng/trừ kèm lý do), vd. miễn phạt vì nghỉ học
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,                      -- + cộng, − trừ
  reason TEXT NOT NULL,
  at INTEGER NOT NULL,
  month TEXT NOT NULL,
  created_by INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_padj_student ON point_adjust(student_id, month);
CREATE TABLE IF NOT EXISTS answer_reports(          -- học sinh báo đáp án sai (kèm ảnh); giáo viên/quản trị duyệt thì đáp án được sửa và bài đã nộp được chấm lại
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL,
  owner_id INTEGER NOT NULL,                    -- giáo viên sở hữu bài/ngân hàng (người duyệt)
  source TEXT NOT NULL,                         -- assignment | practice
  source_id INTEGER NOT NULL,                   -- mã lần nộp (assignment) hoặc mã bài luyện tập (practice)
  assignment_id INTEGER,
  qi INTEGER NOT NULL,                          -- thứ tự câu trong bài học sinh làm
  qid TEXT NOT NULL DEFAULT '',                 -- mã câu hỏi trong ngân hàng
  snapshot TEXT NOT NULL,                       -- câu hỏi học sinh nhìn thấy + đáp án lúc báo (JSON)
  proposed TEXT,                                -- đáp án học sinh cho là đúng (JSON, có thể trống)
  note TEXT NOT NULL DEFAULT '',
  images TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending',       -- pending | approved | rejected
  created_at INTEGER NOT NULL,
  resolved_by INTEGER,
  resolved_at INTEGER,
  resolution TEXT NOT NULL DEFAULT '',
  new_ans TEXT,
  affected TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_rep_owner ON answer_reports(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_rep_stu ON answer_reports(student_id, source, source_id);
CREATE TABLE IF NOT EXISTS help_requests(          -- học sinh hỏi bài (ảnh / chữ): AI giải trước, giáo viên của lớp xem và trả lời khi AI không chắc hoặc học sinh nhờ thêm
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL,
  class_id INTEGER,
  subject TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  images TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'waiting' CHECK(status IN ('ai','waiting','answered','closed')),   -- ai: AI đã trả lời · waiting: chờ giáo viên · answered: giáo viên đã trả lời/xác nhận · closed: học sinh đã hiểu
  ai_answer TEXT,
  ai_solution TEXT,
  ai_conf TEXT,
  ai_note TEXT,
  ai_error TEXT,
  ai_pending INTEGER NOT NULL DEFAULT 0,         -- 1 = AI đang giải (chạy nền, học sinh thấy “AI đang giải…”)
  asked_teacher INTEGER NOT NULL DEFAULT 0,
  teacher_id INTEGER,
  teacher_answer TEXT NOT NULL DEFAULT '',
  teacher_verified INTEGER NOT NULL DEFAULT 0,  -- giáo viên xác nhận lời giải của AI là đúng
  student_seen INTEGER NOT NULL DEFAULT 1,      -- 0 = giáo viên vừa trả lời, học sinh chưa xem
  created_at INTEGER NOT NULL,
  answered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_help_stu ON help_requests(student_id, id);
CREATE INDEX IF NOT EXISTS idx_help_class ON help_requests(class_id, status);
CREATE TABLE IF NOT EXISTS class_schedule(
  class_id INTEGER NOT NULL,
  from_date TEXT NOT NULL,
  days TEXT NOT NULL DEFAULT '{}',
  fee INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(class_id, from_date)
);
CREATE TABLE IF NOT EXISTS attendance(
  student_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('present','absent','none')),
  class_id INTEGER,
  note TEXT NOT NULL DEFAULT '',
  marked_by INTEGER,
  marked_at INTEGER NOT NULL,
  late_min INTEGER NOT NULL DEFAULT 0,
  noisy INTEGER NOT NULL DEFAULT 0,           -- số lần mất trật tự trong buổi
  phone INTEGER NOT NULL DEFAULT 0,           -- số lần dùng điện thoại
  snack INTEGER NOT NULL DEFAULT 0,           -- số lần ăn quà vặt
  PRIMARY KEY(student_id, date)
);
CREATE INDEX IF NOT EXISTS idx_att_date ON attendance(date);
CREATE TABLE IF NOT EXISTS att_close(           -- chốt điểm danh theo ngày + lớp
  date TEXT NOT NULL,
  class_id INTEGER NOT NULL,
  closed_by INTEGER,
  closed_at INTEGER NOT NULL,
  PRIMARY KEY(date, class_id)
);
CREATE TABLE IF NOT EXISTS att_rules(           -- quy tắc phạt muộn / thưởng điểm của từng giáo viên, đổi được theo tháng (áp dụng từ tháng đặt trở đi)
  owner_id INTEGER NOT NULL,
  month TEXT NOT NULL,
  late_fee INTEGER NOT NULL DEFAULT 1000,       -- đồng / phút đi muộn
  reward_min REAL NOT NULL DEFAULT 8,           -- điểm bài kiểm tra tối thiểu (thang 10) để được thưởng
  reward_amount INTEGER NOT NULL DEFAULT 5000,  -- điểm thưởng mỗi bài kiểm tra đạt
  missed_penalty INTEGER NOT NULL DEFAULT 5000, -- điểm bị trừ cho mỗi bài được giao mà quá hạn vẫn chưa nộp
  discipline_fee INTEGER NOT NULL DEFAULT 5000, -- điểm bị trừ cho mỗi lần vi phạm trong buổi học (mất trật tự / dùng điện thoại / ăn quà vặt)
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id, month)
);
CREATE TABLE IF NOT EXISTS tuition_paid(        -- giáo viên đánh dấu học sinh đã đóng học phí của một tháng
  student_id INTEGER NOT NULL,
  month TEXT NOT NULL,
  paid_at INTEGER NOT NULL,
  marked_by INTEGER,
  PRIMARY KEY(student_id, month)
);
CREATE TABLE IF NOT EXISTS student_reward(      -- mức điểm được thưởng riêng của từng học sinh (reward_min < 0 = dùng mức mặc định)
  student_id INTEGER NOT NULL,
  month TEXT NOT NULL,
  reward_min REAL NOT NULL,
  PRIMARY KEY(student_id, month)
);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ref_links(           -- kho tham khảo: link giáo viên ghim / học sinh đề xuất (chỉ lưu link, máy chủ không tải link)
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL,                    -- giáo viên sở hữu (đề xuất của học sinh: giáo viên chủ lớp)
  suggested_by INTEGER,                         -- học sinh đề xuất (NULL nếu giáo viên tự ghim)
  url TEXT NOT NULL,
  platform TEXT NOT NULL,                       -- youtube | tiktok | facebook | web
  title TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  grade TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pinned',        -- pinned | suggested | rejected
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ref_links_owner ON ref_links(owner_id, status);
CREATE TABLE IF NOT EXISTS crawl_sources(       -- cào đề: trang danh mục đề do quản trị viên khai báo theo môn / khối / danh mục
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  grade TEXT NOT NULL,
  cat TEXT NOT NULL,
  url TEXT NOT NULL,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE(subject, grade, cat, url)
);
CREATE TABLE IF NOT EXISTS crawl_items(         -- cào đề: đề tìm được; hàng chờ duyệt của giáo viên (imported) → kho đề (accepted)
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  grade TEXT NOT NULL DEFAULT '',
  cat TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  page_url TEXT NOT NULL,
  file_url TEXT NOT NULL,
  kind TEXT NOT NULL,                           -- pdf | docx | drive | html
  status TEXT NOT NULL DEFAULT 'found',         -- found | manual (web cấm máy tải, giáo viên tải tay) | imported | accepted | rejected | failed
  exam_key TEXT NOT NULL DEFAULT '',
  n_questions INTEGER NOT NULL DEFAULT 0,
  n_noans INTEGER NOT NULL DEFAULT 0,
  lib_id INTEGER,
  file_hash TEXT,
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_id, page_url, file_url)
);
CREATE INDEX IF NOT EXISTS idx_crawl_items_owner ON crawl_items(owner_id, status);
CREATE TABLE IF NOT EXISTS site_settings(     -- cài đặt chung của trang (admin chỉnh), ví dụ key 'exam_countdown' = JSON đồng hồ đếm ngược kỳ thi
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
"""


def init():
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    con = connect()
    con.executescript(SCHEMA)
    # nâng cấp CSDL cũ: thêm cột số phút đi muộn cho bảng điểm danh
    if "late_min" not in [r[1] for r in con.execute("PRAGMA table_info(attendance)").fetchall()]:
        con.execute("ALTER TABLE attendance ADD COLUMN late_min INTEGER NOT NULL DEFAULT 0")
    # loại ảnh: 'answer' = ảnh chụp bài làm tự luận (giới hạn số lượng riêng)
    if "kind" not in [r[1] for r in con.execute("PRAGMA table_info(images)").fetchall()]:
        con.execute("ALTER TABLE images ADD COLUMN kind TEXT NOT NULL DEFAULT ''")
    # bài đăng cũ chỉ có một tệp (posts.file_id) → chuyển sang bảng nhiều tệp (chạy lại an toàn)
    con.execute("INSERT OR IGNORE INTO post_files(post_id, file_id, ord) SELECT id, file_id, 0 FROM posts WHERE file_id IS NOT NULL")
    con.commit()
    hcols = [r[1] for r in con.execute("PRAGMA table_info(help_requests)").fetchall()]
    if hcols and "ai_pending" not in hcols:
        con.execute("ALTER TABLE help_requests ADD COLUMN ai_pending INTEGER NOT NULL DEFAULT 0")
    # bài được giao có được cộng điểm / bị trừ điểm hay không (giáo viên tick riêng từng loại ở tab Bài đã giao); mặc định có cả hai
    cols = [r[1] for r in con.execute("PRAGMA table_info(assignments)").fetchall()]
    for col in ("count_bonus", "count_penalty"):
        if col not in cols:
            con.execute(f"ALTER TABLE assignments ADD COLUMN {col} INTEGER NOT NULL DEFAULT 1")
    # giám sát chống gian lận khi làm bài online: proctor 1 = ghi nhận rời trang / chuyển tab / chụp màn hình…; proctor_max > 0 = tự nộp bài khi đủ số lần
    if "proctor" not in cols:
        con.execute("ALTER TABLE assignments ADD COLUMN proctor INTEGER NOT NULL DEFAULT 1")
    if "proctor_max" not in cols:
        con.execute("ALTER TABLE assignments ADD COLUMN proctor_max INTEGER NOT NULL DEFAULT 0")
    if "proctor" not in [r[1] for r in con.execute("PRAGMA table_info(submissions)").fetchall()]:
        con.execute("ALTER TABLE submissions ADD COLUMN proctor TEXT")   # JSON: số lần theo loại + nhật ký sự kiện của bài làm
    # số lần vi phạm trong buổi học (mất trật tự / dùng điện thoại / ăn quà vặt) và mức phạt mỗi lần
    acols = [r[1] for r in con.execute("PRAGMA table_info(attendance)").fetchall()]
    for col in ("noisy", "phone", "snack"):
        if col not in acols:
            con.execute(f"ALTER TABLE attendance ADD COLUMN {col} INTEGER NOT NULL DEFAULT 0")
    if "leaderboard" not in [r[1] for r in con.execute("PRAGMA table_info(library)").fetchall()]:
        con.execute("ALTER TABLE library ADD COLUMN leaderboard INTEGER NOT NULL DEFAULT 1")   # bảng xếp hạng của đề trong kho
    pcols = [r[1] for r in con.execute("PRAGMA table_info(photo_exams)").fetchall()]
    if "qimgs" not in pcols:
        con.execute("ALTER TABLE photo_exams ADD COLUMN qimgs TEXT NOT NULL DEFAULT '[]'")   # ảnh cắt riêng từng câu của đề ảnh
    if "cuts" not in pcols:
        con.execute("ALTER TABLE photo_exams ADD COLUMN cuts TEXT NOT NULL DEFAULT '{}'")
    if "discipline_fee" not in [r[1] for r in con.execute("PRAGMA table_info(att_rules)").fetchall()]:
        con.execute("ALTER TABLE att_rules ADD COLUMN discipline_fee INTEGER NOT NULL DEFAULT 5000")
    # quy tắc phạt bài được giao quá hạn không làm (mặc định trừ 5.000 điểm mỗi bài)
    if "missed_penalty" not in [r[1] for r in con.execute("PRAGMA table_info(att_rules)").fetchall()]:
        con.execute("ALTER TABLE att_rules ADD COLUMN missed_penalty INTEGER NOT NULL DEFAULT 5000")
    # bài tự luyện tính điểm theo thang mới (scheme=1: điểm thật theo dạng câu) khác bài cũ (scheme=0: số câu đúng)
    if "scheme" not in [r[1] for r in con.execute("PRAGMA table_info(practice)").fetchall()]:
        con.execute("ALTER TABLE practice ADD COLUMN scheme INTEGER NOT NULL DEFAULT 0")
    # lượt làm từ kho đề: lib_id trỏ mục kho đề (NULL = tự luyện theo chuyên đề)
    if "lib_id" not in [r[1] for r in con.execute("PRAGMA table_info(practice)").fetchall()]:
        con.execute("ALTER TABLE practice ADD COLUMN lib_id INTEGER")
    con.execute("CREATE INDEX IF NOT EXISTS idx_practice_lib ON practice(lib_id)")
    # lượt "làm lại câu sai" không cộng điểm thưởng (no_bonus=1)
    if "no_bonus" not in [r[1] for r in con.execute("PRAGMA table_info(practice)").fetchall()]:
        con.execute("ALTER TABLE practice ADD COLUMN no_bonus INTEGER NOT NULL DEFAULT 0")
    # lượt làm từ kho đề của đề ảnh: danh sách mã ảnh các trang (JSON) để xem lại bài sau khi nộp
    if "pages" not in [r[1] for r in con.execute("PRAGMA table_info(practice)").fetchall()]:
        con.execute("ALTER TABLE practice ADD COLUMN pages TEXT NOT NULL DEFAULT '[]'")
    # sổ câu sai: học sinh đánh dấu "đã hiểu" một câu
    con.execute("CREATE TABLE IF NOT EXISTS mistake_marks(student_id INTEGER NOT NULL, qkey TEXT NOT NULL, resolved_at INTEGER NOT NULL, PRIMARY KEY(student_id, qkey))")
    # ma trận số câu theo dạng × mức độ: mặc định của lớp và riêng từng học sinh (JSON, NULL = chưa đặt)
    for tbl in ("classes", "users"):
        if "level_matrix" not in [r[1] for r in con.execute(f"PRAGMA table_info({tbl})").fetchall()]:
            con.execute(f"ALTER TABLE {tbl} ADD COLUMN level_matrix TEXT")
    seed_crawl_sources(con)
    con.execute("PRAGMA journal_mode=WAL")
    con.commit()
    con.close()


def connect():
    con = sqlite3.connect(DB_PATH, timeout=15)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


# Nguồn cào đề cài sẵn (thêm MỘT lần cho mỗi bộ: quản trị viên xóa nguồn nào thì lần khởi động sau không thêm lại)
CRAWL_SEEDS = {
    "toanmath_thcs_v1": [("Toán", str(g), cat, f"https://thcs.toanmath.com/{slug}-toan-{g}")
                         for g in (6, 7, 8, 9)
                         for cat, slug in (("ks", "khao-sat-chat-luong"), ("gk1", "de-thi-giua-hk1"), ("ck1", "de-thi-hk1"),
                                           ("gk2", "de-thi-giua-hk2"), ("ck2", "de-thi-hk2"))]
                        + [("Toán", "9", cat, "https://thcs.toanmath.com/de-thi-tuyen-sinh-lop-10-mon-toan") for cat in ("ts10hp", "ts10hy")],
}


def seed_crawl_sources(con):
    for key, rows in CRAWL_SEEDS.items():
        k = "crawl_seed:" + key
        if con.execute("SELECT 1 FROM site_settings WHERE key=?", (k,)).fetchone():
            continue
        t = int(time.time())
        for subject, grade, cat, url in rows:
            con.execute("INSERT OR IGNORE INTO crawl_sources(subject,grade,cat,url,created_by,created_at) VALUES(?,?,?,?,NULL,?)", (subject, grade, cat, url, t))
        con.execute("INSERT INTO site_settings(key,value,updated_at) VALUES(?,?,?)", (k, str(len(rows)), t))


def now() -> int:
    return int(time.time())
