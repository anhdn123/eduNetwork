"""Sinh khối CSS nền tối tự động cho public/theme.css.

Quét các luật CSS (style.css, app.css, theme.css) và thuộc tính style="..." trong public/*.html, public/*.js,
tìm màu nền sáng / chữ tối / viền sáng viết cứng bằng mã hex rồi sinh luật tương ứng cho html[data-theme=dark].

- Luật theo lớp dùng :where(html[data-theme=dark]) nên độ ưu tiên bằng luật gốc: các luật nền tối viết tay
  (html[data-theme="dark"] ...) vẫn thắng.
- Luật cho style nội dòng cần !important; cũng bọc :where nên luật viết tay có !important vẫn thắng.
Chạy lại sau khi thêm giao diện mới:  python tools/gen_dark_css.py
"""
import colorsys
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent / "public"
THEME = ROOT / "theme.css"
START, END = "/* === NỀN TỐI TỰ SINH (tools/gen_dark_css.py) — không sửa tay === */", "/* === HẾT NỀN TỐI TỰ SINH === */"
D = ":where(html[data-theme=dark])"
BRAND = {"#2a2b86", "#2c2e8f", "#24578e"}
HEX = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])")


def rgb(h):
    h = h.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def lum(c):
    f = lambda v: v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = c
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


def hexs(r, g, b):
    return "#%02x%02x%02x" % tuple(round(max(0, min(1, v)) * 255) for v in (r, g, b))


def hls(c):
    return colorsys.rgb_to_hls(*c)


def dark_bg(h):
    c = rgb(h)
    if lum(c) <= 0.55:
        return None
    hh, l, s = hls(c)
    if s < 0.18 or l > 0.985:
        hh, s = 232 / 360, 0.3
    else:
        s = min(s, 0.45)
    return hexs(*colorsys.hls_to_rgb(hh, min(0.26, 0.13 + (1 - l) * 0.5), s))


def light_text(h):
    if h.lower() in BRAND:
        return "var(--accent-ink,#c7c9ff)"
    c = rgb(h)
    if lum(c) >= 0.18:
        return None
    hh, l, s = hls(c)
    if s < 0.15:
        s = 0.12
        hh = 228 / 360
    else:
        s = min(s, 0.75)
    return hexs(*colorsys.hls_to_rgb(hh, max(0.62, 0.93 - 0.6 * l), s))


def dark_border(h):
    c = rgb(h)
    if lum(c) <= 0.5:
        return None
    hh, l, s = hls(c)
    if s < 0.2:
        return "var(--line)"
    return hexs(*colorsys.hls_to_rgb(hh, 0.3, min(s, 0.35)))


def map_bg_value(v):
    """Giá trị background: thay mọi mã hex sáng; trả None nếu không có gì để đổi."""
    changed = False

    def rep(m):
        nonlocal changed
        d = dark_bg(m.group(0))
        if d:
            changed = True
            return d
        return m.group(0)
    def rep_rgba(m):
        nonlocal changed
        parts = [x.strip() for x in m.group(1).split(",")]
        try:
            r, g, b = (float(x) for x in parts[:3])
        except ValueError:
            return m.group(0)
        a = parts[3] if len(parts) > 3 else "1"
        d = dark_bg("#%02x%02x%02x" % (round(r), round(g), round(b)))
        if not d:
            return m.group(0)
        changed = True
        c = rgb(d)
        return "rgba(%d,%d,%d,%s)" % (round(c[0] * 255), round(c[1] * 255), round(c[2] * 255), a)
    if "url(" in v:
        return None
    out = re.sub(r"rgba?\(([^)]*)\)", rep_rgba, HEX.sub(rep, v))
    return out if changed else None


BGP = re.compile(r"(?<![-\w])(background(?:-color)?)\s*:\s*([^;!}]+)")
CP = re.compile(r"(?<![-\w])color\s*:\s*(#[0-9a-fA-F]{3,6})\b")
BP = re.compile(r"(?<![-\w])(border(?:-(?:top|bottom|left|right))?(?:-color)?)\s*:\s*([^;!}]*?)(#[0-9a-fA-F]{3,6})\b")


def decls_for(body):
    out = []
    imp = lambda m: "!important" if body[m.end():].lstrip().startswith("!important") else ""
    for m in BGP.finditer(body):
        prop, val = m.groups()
        nv = map_bg_value(val.strip())
        if nv:
            out.append(f"{prop}:{nv}" + imp(m))
    for m in CP.finditer(body):
        t = light_text(m.group(1))
        if t:
            out.append(f"color:{t}" + imp(m))
    for m in BP.finditer(body):
        prop, _pre, h = m.groups()
        b = dark_border(h)
        if b:
            side = prop.replace("-color", "")
            rest = body[m.end():].split(";")[0]
            out.append(f"{side}-color:{b}" + ("!important" if "!important" in rest else ""))
    seen, res = set(), []
    for d in out:
        k = d.split(":")[0]
        if k not in seen:
            seen.add(k)
            res.append(d)
    return res


def strip_comments(css):
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


def walk(css, media=None, acc=None):
    """Duyệt luật CSS (một mức @media lồng). Bỏ @keyframes, @font-face, @media print."""
    acc = [] if acc is None else acc
    i, n = 0, len(css)
    while i < n:
        j = css.find("{", i)
        if j < 0:
            break
        sel = css[i:j].strip()
        if sel.startswith("@"):
            depth, k = 1, j + 1
            while k < n and depth:
                depth += {"{": 1, "}": -1}.get(css[k], 0)
                k += 1
            inner = css[j + 1:k - 1]
            if sel.startswith("@media") and "print" not in sel:
                walk(inner, sel, acc)
            i = k
            continue
        k = css.find("}", j)
        body = css[j + 1:k]
        i = k + 1
        if "data-theme" in sel or not sel:
            continue
        d = decls_for(body)
        if d:
            sels = [s.strip() for s in sel.split(",") if s.strip() and "data-theme" not in s and not s.strip().startswith(("html", ":root"))]
            if sels:
                acc.append((media, ",".join(f"{D} {s}" for s in sels), d))
    return acc


def css_rules():
    acc = []
    for f in ("style.css", "app.css", "theme.css"):
        css = (ROOT / f).read_text(encoding="utf-8")
        if f == "theme.css" and START in css:
            css = css[:css.index(START)] + css[css.index(END) + len(END):]
        walk(strip_comments(css), None, acc)
    for f in sorted(ROOT.glob("*.html")):
        for blk in re.findall(r"<style[^>]*>(.*?)</style>", f.read_text(encoding="utf-8"), flags=re.S):
            walk(strip_comments(blk), None, acc)
    return acc


def inline_rules():
    styles = set()
    for f in sorted(list(ROOT.glob("*.html")) + list(ROOT.glob("*.js"))):
        if f.name in ("sw.js",):
            continue
        txt = f.read_text(encoding="utf-8")
        for m in re.finditer(r"style=(\"|')(.*?)\1", txt, flags=re.S):
            styles.add(m.group(2))
        for m in re.finditer(r"\.style\.cssText\s*=\s*(['\"`])(.*?)\1", txt, flags=re.S):
            styles.add(m.group(2))
    bg, col, bor = {}, {}, {}
    for st in styles:
        for prop, val in BGP.findall(st):
            v = val.strip()
            if re.search(r"[\x27\"`{}\\$<>]", v):
                continue
            nv = map_bg_value(v)
            if nv:
                bg.setdefault((prop, v), nv)
        for h in CP.findall(st):
            t = light_text(h)
            if t:
                col[h] = t
        for prop, pre, h in BP.findall(st):
            b = dark_border(h)
            if b:
                bor[h] = b
    lines = []
    for (prop, v), nv in sorted(bg.items()):
        sel = ",".join(f'{D} [style*="{p}{sep}{v}"]' for p in ([prop] if prop != "background" else ["background"]) for sep in (":", ": "))
        lines.append(f"{sel}{{{prop}:{nv}!important}}")
    for h, t in sorted(col.items()):
        sel = ",".join(f'{D} [style{op}"{pre}color{sep}{h}"]' for op, pre in (("^=", ""), ("*=", ";"), ("*=", "; ")) for sep in (":", ": "))
        lines.append(f"{sel}{{color:{t}!important}}")
    for h, b in sorted(bor.items()):
        lines.append(f'{D} [style*="solid {h}"],{D} [style*="border-color:{h}"]{{border-color:{b}!important}}')
    return lines


def build():
    out, cur = [START], None
    for media, sel, decls in css_rules():
        if media != cur:
            if cur:
                out.append("}")
            if media:
                out.append(media + "{")
            cur = media
        out.append(f"{sel}{{{';'.join(decls)}}}")
    if cur:
        out.append("}")
    out += inline_rules()
    out.append(END)
    return "\n".join(out)


def main():
    import sys
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    css = THEME.read_text(encoding="utf-8")
    if START in css:
        css = css[:css.index(START)].rstrip("\n") + "\n" + css[css.index(END) + len(END):].lstrip("\n")
    block = build()
    css = css.rstrip("\n") + "\n" + block + "\n"
    THEME.write_text(css, encoding="utf-8", newline="")
    print("Đã sinh", block.count("\n") - 1, "dòng luật nền tối")


if __name__ == "__main__":
    main()
