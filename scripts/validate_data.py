#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""data/campaigns.json 스키마·품질 검증.

사용법: python3 scripts/validate_data.py [data/campaigns.json]
검증 실패 시 exit code 1.
"""
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
VALID_CHANNELS = {"블로그", "인스타그램", "릴스", "유튜브", "틱톡", "클립", "구매평", "샤오홍슈"}
VALID_TYPES = {"방문형", "배송형", "기자단", "구매평", "기타"}
VALID_CATEGORIES = {"뷰티", "패션", "맛집·카페", "헤어·뷰티샵", "숙박·여행", "건강·운동", "라이프·가전", "기타"}
VALID_REWARD_KINDS = {"원고료 확정", "원고료 제안 가능", "제공형"}
VALID_REWARD_UNITS = {"", "원", "P", "가치"}
VALID_LANGS = {"ko", "en"}
VALID_REGIONS = {"서울", "경기", "인천", "부산", "대구", "대전", "광주", "울산", "세종",
                 "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주", "재택", "전국"}
REQUIRED = ["id", "source", "site", "title", "url", "channels", "types", "regions",
            "reward", "rewardText", "rewardUnit", "offer", "applicants", "recruit", "deadline", "alwaysOpen", "firstSeen",
            "category", "rewardKind", "lang"]
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "campaigns.json")
    doc = json.load(open(path, encoding="utf-8"))
    errors, warnings = [], []
    for k in ("generatedAt", "today", "total", "sources", "campaigns"):
        if k not in doc:
            errors.append(f"missing top-level key: {k}")
    items = doc.get("campaigns") or []
    if doc.get("total") != len(items):
        errors.append(f"total({doc.get('total')}) != len(campaigns)({len(items)})")

    today = datetime.now(KST).date()
    ids = set()
    src_count = Counter()
    ch, ty, rg = Counter(), Counter(), Counter()
    cat = Counter()
    missing_deadline = 0

    for i, it in enumerate(items):
        tag = f"[{i}] {it.get('id')}"
        for k in REQUIRED:
            if k not in it:
                errors.append(f"{tag}: missing field {k}")
        if not it.get("id") or not it.get("title") or not it.get("url"):
            errors.append(f"{tag}: empty id/title/url")
        if it.get("id") in ids:
            errors.append(f"{tag}: duplicate id")
        ids.add(it.get("id"))
        if not str(it.get("url", "")).startswith(("http://", "https://")):
            errors.append(f"{tag}: url is not http(s): {it.get('url')}")
        if it.get("id") and not str(it.get("id")).startswith(str(it.get("source")) + "-"):
            warnings.append(f"{tag}: id prefix differs from source")
        for c in it.get("channels") or []:
            if c not in VALID_CHANNELS:
                errors.append(f"{tag}: invalid channel {c}")
        for t in it.get("types") or []:
            if t not in VALID_TYPES:
                errors.append(f"{tag}: invalid type {t}")
        for r in it.get("regions") or []:
            if r not in VALID_REGIONS:
                errors.append(f"{tag}: invalid region {r}")
        if it.get("category") not in VALID_CATEGORIES:
            errors.append(f"{tag}: invalid category {it.get('category')!r}")
        elif it.get("category"):
            cat[it["category"]] += 1
        if it.get("rewardKind") not in VALID_REWARD_KINDS:
            errors.append(f"{tag}: invalid rewardKind {it.get('rewardKind')!r}")
        if it.get("rewardUnit") not in VALID_REWARD_UNITS:
            errors.append(f"{tag}: invalid rewardUnit {it.get('rewardUnit')!r}")
        if (it.get("reward") or 0) > 0 and not it.get("rewardUnit"):
            errors.append(f"{tag}: reward>0 but rewardUnit is empty")
        if it.get("lang") not in VALID_LANGS:
            errors.append(f"{tag}: invalid lang {it.get('lang')!r}")
        dl = it.get("deadline")
        if dl is not None:
            if not DATE_RE.match(str(dl)):
                errors.append(f"{tag}: bad deadline format {dl}")
            else:
                try:
                    if datetime.strptime(dl, "%Y-%m-%d").date() < today and not it.get("alwaysOpen"):
                        errors.append(f"{tag}: expired deadline {dl} (today {today})")
                except ValueError:
                    errors.append(f"{tag}: impossible date {dl}")
        else:
            missing_deadline += 1
        if not isinstance(it.get("reward"), (int, type(None))) or (it.get("reward") or 0) < 0:
            errors.append(f"{tag}: reward is not a non-negative int: {it.get('reward')!r}")
        for nk in ("applicants", "recruit"):
            if it.get(nk) is not None and (not isinstance(it.get(nk), int) or it.get(nk) < 0):
                errors.append(f"{tag}: {nk} invalid: {it.get(nk)!r}")
        if not isinstance(it.get("channels"), list) or not isinstance(it.get("types"), list) or not isinstance(it.get("regions"), list):
            errors.append(f"{tag}: channels/types/regions must be lists")
        if os.environ.get("STRICT") == "1" and not it.get("types"):
            warnings.append(f"{tag}: no types")
        src_count[it.get("source")] += 1
        for c in it.get("channels") or []: ch[c] += 1
        for t in it.get("types") or []: ty[t] += 1
        for r in it.get("regions") or []: rg[r] += 1

    for s in doc.get("sources") or []:
        if s["count"] != src_count.get(s["id"], 0):
            errors.append(f"source count mismatch: {s['id']} says {s['count']} / actual {src_count.get(s['id'], 0)}")
        if not s.get("ok") and not s.get("error"):
            warnings.append(f"source {s['id']} not ok without error message")

    print(f"file: {path} ({os.path.getsize(path)/1024:.1f} KB)")
    print(f"generatedAt: {doc.get('generatedAt')} / today: {doc.get('today')} / total: {len(items)}")
    print("\n[per source]")
    for s in doc.get("sources") or []:
        print(f"  {s['name']:<10} ({s['id']:<13}) {s['count']:>5}건  {'ok' if s['ok'] else 'ERROR: ' + str(s.get('error'))}")
    print("\nchannels:", dict(ch.most_common()))
    print("types:   ", dict(ty.most_common()))
    print("regions: ", dict(rg.most_common()))
    print("category:", dict(cat.most_common()))
    print(f"\nitems without deadline (상시/미상): {missing_deadline}")
    print(f"distinct ids: {len(ids)}")
    if warnings:
        print(f"\n[warnings] {len(warnings)}")
        for w in warnings[:20]:
            print("  -", w)
    if errors:
        print(f"\n[ERRORS] {len(errors)}")
        for e in errors[:40]:
            print("  -", e)
        sys.exit(1)
    print("\nVALID ✔")


if __name__ == "__main__":
    main()
