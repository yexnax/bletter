#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""개발용: 원격 브라우저에서 로컬 HTML을 미리보기 위한 gzip+base64 페이로드 생성.

- 프론트엔드(index.html/style.css/app.js/config.js)와 데이터 일부를 묶어
  한 줄 base64(gzip) 문자열로 출력합니다. 브라우저 콘솔/평가 도구에서 풀어 사용합니다.
  (배포 산출물에는 사용되지 않습니다.)
"""
import base64, gzip, json, os, re, sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def minify_css(css):
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    css = re.sub(r"\s+", " ", css)
    css = re.sub(r"\s*([{}:;,>])\s*", r"\1", css)
    return css.strip()

def minify_js(js):
    # 아주 단순한 공백 축소(문자열 안은 건드리지 않도록 줄 단위 앞 공백 + 빈 줄만 제거)
    lines = []
    for ln in js.splitlines():
        s = ln.strip()
        if not s or s.startswith("//"):
            continue
        lines.append(s)
    return "\n".join(lines)

def main():
    n_per_source = int(sys.argv[1]) if len(sys.argv) > 1 else 14
    html = open(os.path.join(BASE, "index.html"), encoding="utf-8").read()
    body = re.search(r"<body[^>]*>(.*?)</body>", html, re.S).group(1)
    # <script> 태그는 빼고 마크업만
    body = re.sub(r"<script[^>]*>.*?</script>", "", body, flags=re.S)
    css = minify_css(open(os.path.join(BASE, "style.css"), encoding="utf-8").read())
    cfg = open(os.path.join(BASE, "config.js"), encoding="utf-8").read()
    app = minify_js(open(os.path.join(BASE, "app.js"), encoding="utf-8").read())
    data = json.load(open(os.path.join(BASE, "data", "campaigns.json"), encoding="utf-8"))
    by = {}
    for c in data["campaigns"]:
        by.setdefault(c["source"], []).append(c)
    pick = []
    for src, items in by.items():
        # 마감 임박/포인트/지역 다양한 표본
        items = sorted(items, key=lambda x: (x["deadline"] or "9999", -(x["reward"] or 0)))
        step = max(1, len(items) // n_per_source)
        pick.extend(items[::step][:n_per_source])
    # 채널별 표본을 최소 3건씩 보장 — 희소 채널(틱톡·유튜브)도 채널 필터 검증에 포함되도록
    picked_ids = {c["id"] for c in pick}
    for ch in ("인스타그램", "릴스", "클립", "틱톡", "블로그", "유튜브"):
        cand = [c for c in data["campaigns"]
                if ch in (c.get("channels") or []) and c["id"] not in picked_ids]
        for c in cand[:3]:
            pick.append(c)
            picked_ids.add(c["id"])
    sub = {
        "generatedAt": data["generatedAt"], "today": data["today"], "total": len(pick),
        "sources": data["sources"], "campaigns": pick,
    }
    payload = {
        "body": body, "css": css, "cfg": cfg, "app": app, "data": sub,
        "title": "브레터 (Bletter) — 크리에이터를 위한 돈 되는 협업·체험단 레터",
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz = gzip.compress(raw, 9)
    b64 = base64.b64encode(gz).decode("ascii")
    out = os.path.join(BASE, "raw", "preview_payload.b64")
    open(out, "w").write(b64)
    print(f"items={len(pick)} raw={len(raw)/1024:.1f}KB gz={len(gz)/1024:.1f}KB b64={len(b64)/1024:.1f}KB -> {out}", file=sys.stderr)

if __name__ == "__main__":
    main()
