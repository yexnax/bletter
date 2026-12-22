#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""기존 data/campaigns.json의 '전국'·빈 지역을 보강된 지역 추출 로직으로 재분류.

- 저장된 제목·제공내역으로 먼저 재판정하고,
- 제목·제공내역에 장소가 없는 브랜더진(캠페인 소개)·위뷰(매장 주소) 건만 상세 페이지를 확인한다.
- 그 밖의 '전국'·빈 지역 건은 그대로 둔다(온라인·전화·전국 매장 등).

사용법:
  python3 scripts/reclassify_regions.py            # 미리보기(파일 변경 없음)
  python3 scripts/reclassify_regions.py --write    # data/campaigns.json에 반영
"""
import argparse
import json
import os
import re
import sys

from lxml import html as LH

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import crawl  # noqa: E402


def detail_text(url):
    r = crawl.http_get(url, sleep=0.1, retries=2)
    if r is None:
        return ""
    doc = LH.fromstring(r.text)
    for s in doc.xpath("//script|//style|//noscript"):
        s.getparent().remove(s)
    return re.sub(r"\s+", " ", doc.text_content()).strip()


def reclassify(doc):
    """regions가 [] 또는 ['전국']인 캠페인만 재판정. 변경 목록 반환."""
    changes = []
    for c in doc.get("campaigns") or []:
        old = c.get("regions") or []
        if old not in ([], ["전국"]):
            continue
        types = c.get("types") or []
        title, offer = c.get("title", ""), c.get("offer", "")
        new = crawl.extract_regions(title, offer)

        if c.get("source") == "brandazine" and ("방문형" in types or "기자단" in types):
            if not any(r in crawl.REAL_SIDO for r in new):
                intro = crawl.brandazine_intro(detail_text(c.get("url", "")))
                if intro:
                    new = crawl.extract_regions(title, offer, intro)

        if c.get("source") == "weu" and "방문형" in types and not new:
            new = crawl.regions_from_store_detail(c.get("url", ""))

        new = crawl.uniq_keep_order(new, crawl.REGION_ORDER)
        if new and set(new) != set(old):
            changes.append({
                "id": c.get("id"), "source": c.get("source"), "title": title,
                "before": old, "after": new,
            })
            c["regions"] = new
    return changes


def main():
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ap = argparse.ArgumentParser()
    ap.add_argument("--path", default=os.path.join(base, "data", "campaigns.json"))
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()

    doc = json.load(open(args.path, encoding="utf-8"))
    changes = reclassify(doc)

    print(f"reclassified: {len(changes)}건")
    for ch in changes:
        print(f"- [{ch['source']}] {ch['before']} -> {ch['after']} | {ch['title']}  ({ch['id']})")

    if args.write and changes:
        with open(args.path, "w", encoding="utf-8") as fp:
            json.dump(doc, fp, ensure_ascii=False, separators=(",", ":"))
        print(f"\nwritten: {args.path}")
    elif not args.write:
        print("\n(dry-run — --write 를 붙이면 반영됩니다)")


if __name__ == "__main__":
    main()
