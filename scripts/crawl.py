#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""체험단 통합검색 수집기 (crawl.py)

국내 주요 체험단 사이트의 공개 목록(JSON API / SSR HTML / AJAX)을 읽어
data/campaigns.json 하나로 정규화합니다.

- 각 항목에는 제목, 원본 링크, 제공내역 요약, 채널·유형·지역, 포인트/원고료,
  신청/모집 인원, 마감일, 사이트명이 들어갑니다.
- 본문·이미지 원본을 복제하지 않고 제목·요약·원본 링크만 모읍니다(저작권 안전).
- 사이트별 robots.txt를 확인한 뒤 수집합니다(차단·금지 경로는 제외: sites.json 참고).

사용법:
  python3 scripts/crawl.py                 # 전체 수집 → data/campaigns.json
  python3 scripts/crawl.py --only reviewnote,ringble
  python3 scripts/crawl.py --out data/campaigns.json --verbose
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from urllib.parse import urljoin, quote

import requests
from lxml import html as LH

KST = timezone(timedelta(hours=9))
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_OUT = os.path.join(BASE, "data", "campaigns.json")

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0 Safari/537.36")
HEADERS = {"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9"}

SESSION = requests.Session()
SESSION.headers.update(HEADERS)

TODAY = datetime.now(KST).date()

# canonical values ---------------------------------------------------------
# 채널 값은 데이터에 그대로 저장하고, 화면 표기는 app.js의 CHANNEL_LABEL에서 매핑한다.
#   인스타그램 → "인스타 피드", 릴스 → "인스타 릴스", 클립 → "네이버 클립" (틱톡·블로그·유튜브는 그대로)
CHANNEL_ORDER = ["블로그", "인스타그램", "릴스", "유튜브", "틱톡", "클립", "구매평"]
TYPE_ORDER = ["방문형", "배송형", "기자단", "구매평", "기타"]
REGION_ORDER = ["서울", "경기", "인천", "부산", "대구", "대전", "광주", "울산", "세종",
                "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주", "재택", "전국"]

SIDO_PATTERNS = [
    ("서울", r"서울(?:특별시|시)?"), ("부산", r"부산(?:광역시|시)?"), ("대구", r"대구(?:광역시|시)?"),
    ("인천", r"인천(?:광역시|시)?"), ("광주", r"광주(?:광역시|시)?"), ("대전", r"대전(?:광역시|시)?"),
    ("울산", r"울산(?:광역시|시)?"), ("세종", r"세종(?:특별자치시|시)?"),
    ("경기", r"경기(?:도)?"), ("강원", r"강원(?:도|특별자치도)?"),
    ("충북", r"충청북도|충북"), ("충남", r"충청남도|충남"),
    ("전북", r"전라북도|전북|전북특별자치도"), ("전남", r"전라남도|전남"),
    ("경북", r"경상북도|경북"), ("경남", r"경상남도|경남"), ("제주", r"제주(?:도|특별자치도)?"),
]


def log(msg, verbose=False):
    if verbose:
        print(msg, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- HTTP ----
def http_get(url, params=None, referer=None, timeout=20, retries=3, sleep=0.15, headers=None):
    """Polite GET with retry/backoff. Returns requests.Response or None."""
    h = dict(HEADERS)
    if referer:
        h["Referer"] = referer
    if headers:
        h.update(headers)
    last_err = None
    for attempt in range(retries):
        try:
            r = SESSION.get(url, params=params, headers=h, timeout=timeout)
            if r.status_code == 429:
                wait = min(60, 3 + attempt * 4)
                try:
                    wait = int(r.json().get("retryAfterSeconds") or wait)
                except Exception:
                    pass
                time.sleep(wait)
                last_err = "HTTP 429"
                continue
            if r.status_code >= 500:
                last_err = f"HTTP {r.status_code}"
                time.sleep(1.5 + attempt * 1.5)
                continue
            if r.status_code != 200:
                last_err = f"HTTP {r.status_code}"
                return None
            if sleep:
                time.sleep(sleep)
            return r
        except Exception as e:  # network / timeout
            last_err = f"{type(e).__name__}: {e}"
            time.sleep(1.2 + attempt * 1.2)
    log(f"  [fail] {url} {params} -> {last_err}")
    return None


def http_json(url, params=None, referer=None, **kw):
    r = http_get(url, params=params, referer=referer, **kw)
    if r is None:
        return None
    try:
        return r.json()
    except Exception:
        return None


# ------------------------------------------------------------ normalize ----
def to_int(text):
    if text is None:
        return None
    if isinstance(text, (int, float)):
        return int(text)
    m = re.search(r"[\d,]+", str(text))
    if not m:
        return None
    try:
        return int(m.group(0).replace(",", ""))
    except Exception:
        return None


def fmt_points(n):
    if n is None:
        return ""
    return f"{int(n):,}P"


def parse_deadline_text(text):
    """'D-Day 8', '1일 남음', '오늘 마감', '상시모집', '2026-12-28', '2026/12/28 23:59:59'."""
    if not text:
        return None, False
    t = str(text).strip()
    if not t:
        return None, False
    if "상시" in t:
        return None, True
    if "오늘" in t and ("마감" in t or "오늘" == t):
        return TODAY.isoformat(), False
    m = re.search(r"D[- ]?Day\s*(\d+)", t, re.I)
    if m:
        return (TODAY + timedelta(days=int(m.group(1)))).isoformat(), False
    m = re.search(r"(\d+)\s*일\s*(?:남음|후)", t)
    if m:
        return (TODAY + timedelta(days=int(m.group(1)))).isoformat(), False
    m = re.search(r"(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})", t)
    if m:
        return f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}", False
    if "마감" in t:
        return None, False
    return None, False


def iso_to_kst_date(s):
    """2026-12-28T14:59:59.999Z -> 2026-12-28 (KST 기준 날짜)"""
    if not s:
        return None
    try:
        s2 = s.replace("Z", "+00:00")
        dt = datetime.fromisoformat(s2)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(KST).date().isoformat()
    except Exception:
        m = re.search(r"(20\d{2}-\d{2}-\d{2})", str(s))
        return m.group(1) if m else None


# 시·군 이름 → 시·도 매핑(제목 대괄호에 시·도 없이 시·군만 있는 경우: '[용인시/동백동]')
CITY_TO_SIDO = {
    "수원": "경기", "성남": "경기", "용인": "경기", "고양": "경기", "부천": "경기", "안산": "경기",
    "안양": "경기", "화성": "경기", "평택": "경기", "남양주": "경기", "시흥": "경기", "파주": "경기",
    "김포": "경기", "의정부": "경기", "하남": "경기", "오산": "경기", "이천": "경기", "안성": "경기",
    "포천": "경기", "양주": "경기", "구리": "경기", "여주": "경기", "과천": "경기", "군포": "경기",
    "의왕": "경기", "동두천": "경기", "양평": "경기", "가평": "경기", "연천": "경기", "분당": "경기",
    "판교": "경기", "광교": "경기", "송도": "인천", "청라": "인천", "검단": "인천", "영종": "인천",
    "해운대": "부산", "서면": "부산", "광안리": "부산", "수영": "부산", "사상": "부산", "기장": "부산",
    "동래": "부산", "연제": "부산", "부산진": "부산", "금정": "부산", "북구": "부산",
    "달서": "대구", "수성": "대구", "동성로": "대구", "유성": "대전", "세종시": "세종",
    "춘천": "강원", "원주": "강원", "강릉": "강원", "속초": "강원", "청주": "충북", "충주": "충북",
    "천안": "충남", "아산": "충남", "전주": "전북", "여수": "전남", "순천": "전남", "목포": "전남",
    "포항": "경북", "경주": "경북", "김천": "경북", "구미": "경북", "안동": "경북",
    "창원": "경남", "김해": "경남", "양산": "경남", "진주": "경남", "거제": "경남", "통영": "경남",
    "서귀포": "제주",
}


def regions_from_text(text):
    """제목의 [대괄호] 안에서만 시·도를 찾는다(브랜드명 오탐 방지)."""
    if not text:
        return []
    out = []
    for br in re.findall(r"\[([^\[\]]{1,30})\]", text):
        b = br.strip()
        if "전국" in b or "온라인" in b:
            out.append("전국")
        if "재택" in b or "비대면" in b or "택배" in b:
            out.append("재택")
        found = False
        for name, pat in SIDO_PATTERNS:
            if re.search(pat, b) and name not in out:
                out.append(name); found = True
        if not found:
            for city, sido in CITY_TO_SIDO.items():
                if city in b and sido not in out:
                    out.append(sido); found = True
    return out


def regions_from_free_text(text):
    """지역명이 문장 안에 그대로 있는 경우(미블 '인천 가정역')."""
    if not text:
        return []
    for name, pat in SIDO_PATTERNS:
        if re.search(pat, text):
            return [name]
    return []


def channel_from_media_text(text):
    if not text:
        return []
    t = text.replace(" ", "")
    out = []
    mapping = [
        ("인스타", "인스타그램"), ("릴스", "릴스"), ("블로그", "블로그"),
        ("유튜브", "유튜브"), ("쇼츠", "유튜브"), ("틱톡", "틱톡"), ("클립", "클립"),
    ]
    for key, val in mapping:
        if key in t and val not in out:
            out.append(val)
    return out


def map_reviewnote_channel(ch):
    return {
        "BLOG": ["블로그"], "BLOG_CLIP": ["블로그", "클립"], "INSTAGRAM": ["인스타그램"],
        "REELS": ["릴스"], "YOUTUBE": ["유튜브"], "SHORTS": ["유튜브"], "TIKTOK": ["틱톡"],
        "CLIP": ["클립"],
    }.get((ch or "").upper(), [])


def map_reviewnote_type(sort):
    return {
        "VISIT": ["방문형"], "DELIVERY": ["배송형"], "TAKEOUT": ["방문형"],
        "REPORTER": ["기자단"], "PAYBACK": ["구매평"], "ETC": ["기타"],
    }.get((sort or "").upper(), ["기타"])


def map_generic_type(t):
    t = (t or "").strip()
    if "방문" in t:
        return ["방문형"]
    if "배송" in t or t in ("제품", "제품제공"):
        return ["배송형"]
    if "기자" in t:
        return ["기자단"]
    if "구매" in t or "상품평" in t or "페이백" in t or "쇼핑몰" in t:
        return ["구매평"]
    if "체험" in t:
        return ["방문형"]
    return []


def uniq_keep_order(vals, order=None):
    out = []
    for v in vals:
        if v and v not in out:
            out.append(v)
    if order:
        out.sort(key=lambda x: order.index(x) if x in order else 999)
    return out


def mk(source, site, native_id, title, url, **kw):
    """Return normalized campaign dict (firstSeen filled later)."""
    title = re.sub(r"\s+", " ", str(title or "")).strip()
    offer = re.sub(r"\s+", " ", str(kw.get("offer") or "")).strip()
    return {
        "id": f"{source}-{native_id}",
        "source": source,
        "site": site,
        "title": title,
        "url": url,
        "image": kw.get("image") or "",
        "channels": uniq_keep_order(kw.get("channels") or [], CHANNEL_ORDER),
        "types": uniq_keep_order(kw.get("types") or [], TYPE_ORDER),
        "regions": uniq_keep_order(kw.get("regions") or [], REGION_ORDER),
        "district": kw.get("district") or "",
        "reward": kw.get("reward"),
        "rewardText": kw.get("rewardText") or "",
        "offer": offer,
        "applicants": kw.get("applicants"),
        "recruit": kw.get("recruit"),
        "deadline": kw.get("deadline"),
        "alwaysOpen": bool(kw.get("alwaysOpen")),
    }


def is_expired(deadline):
    if not deadline:
        return False
    try:
        return datetime.strptime(deadline, "%Y-%m-%d").date() < TODAY
    except Exception:
        return False


def clean_dedup(items):
    seen = {}
    for it in items:
        if not it.get("title") or not it.get("url"):
            continue
        if is_expired(it.get("deadline")):
            continue
        seen[it["id"]] = it
    return list(seen.values())


# ------------------------------------------------------------- crawlers ----
def crawl_reviewnote(verbose=False):
    """리뷰노트 — 공개 JSON API (/api/v2/campaigns)."""
    src, site = "reviewnote", "리뷰노트"
    out = []
    channels = ["BLOG", "BLOG_CLIP", "INSTAGRAM", "REELS", "YOUTUBE", "SHORTS", "TIKTOK", "CLIP"]
    for ch in channels:
        pages = 0
        for page in range(0, 21):
            d = http_json("https://www.reviewnote.co.kr/api/v2/campaigns",
                          params={"page": page, "channel": ch},
                          headers={"Accept": "application/json"}, sleep=0.07)
            if not d:
                break
            objs = d.get("objects") or []
            if not objs:
                break
            pages += 1
            for o in objs:
                if (o.get("status") or "").upper() != "SELECT":
                    continue
                deadline = iso_to_kst_date(o.get("applyEndAt"))
                if is_expired(deadline):
                    continue
                key = o.get("imageKey") or ""
                img = ""
                if key:
                    inner = ("https://firebasestorage.googleapis.com/v0/b/reviewnote-e92d9.appspot.com/o/"
                             + quote(key, safe="") + "?alt=media")
                    img = ("https://img.reviewnote.cloud/cdn-cgi/image/"
                           "width=384,quality=60,format=auto,fit=scale-down/" + inner)
                pt = to_int(o.get("infPoint")) or 0
                city = o.get("city") or ""
                districts = (o.get("sido") or {}).get("name") or ""
                out.append(mk(
                    src, site, o.get("id"),
                    title=o.get("title"),
                    url=f"https://www.reviewnote.co.kr/campaigns/{o.get('id')}",
                    image=img,
                    channels=map_reviewnote_channel(o.get("channel")),
                    types=map_reviewnote_type(o.get("sort")),
                    regions=[city] if city else [],
                    district="" if districts == city else districts,
                    reward=pt, rewardText=fmt_points(pt),
                    offer=o.get("offer") or "",
                    applicants=o.get("applicantCount"),
                    recruit=o.get("infNum"),
                    deadline=deadline,
                ))
            if not d.get("has_more"):
                break
        log(f"  reviewnote[{ch}] pages={pages} total={len(out)}", verbose)
    return clean_dedup(out)


def crawl_reviewwave(verbose=False):
    """리뷰웨이브 — campaign_list.php?json=list (20/page)."""
    return _cms_crawl(
        source="reviewwave", site="리뷰웨이브",
        endpoint="https://www.reviewwave.kr/campaign_list.php",
        detail="https://www.reviewwave.kr/campaign.php?cp_id=",
        img_base="https://www.reviewwave.kr/",
        params={"json": "list", "category_id": "", "keyword": "", "cp_media": "", "orderby": "cp_id"},
        max_pages=30, verbose=verbose,
    )


def crawl_bloglab(verbose=False):
    """블로그랩 — campaign_list.php?json=list."""
    return _cms_crawl(
        source="bloglab", site="블로그랩",
        endpoint="https://bloglab.kr/campaign_list.php",
        detail="https://bloglab.kr/campaign.php?cp_id=",
        img_base="https://bloglab.kr/",
        params={"json": "list", "orderby": "cp_id"},
        max_pages=10, verbose=verbose,
    )


def crawl_assaview(verbose=False):
    """아싸뷰 — campaign_list.php?json=list (20/page, cp_is_open/cp_countdown)."""
    src, site = "assaview", "아싸뷰"
    out = []
    for page in range(1, 40):
        d = http_json("https://assaview.co.kr/campaign_list.php",
                      params={"json": "list", "page": page},
                      referer="https://assaview.co.kr/campaign_list.php",
                      headers={"X-Requested-With": "XMLHttpRequest"}, sleep=0.12)
        if not d:
            break
        lst = d.get("list") or []
        if not lst:
            break
        for it in lst:
            if str(it.get("cp_is_open")).lower() != "true":
                continue
            deadline, always = parse_deadline_text(it.get("cp_countdown") or "")
            if is_expired(deadline):
                continue
            cid = it.get("cp_id")
            ch = []
            if str(it.get("cp_media_blog")) == "1": ch.append("블로그")
            if str(it.get("cp_media_instagram")) == "1": ch.append("인스타그램")
            if str(it.get("cp_media_reels")) == "1": ch.append("릴스")
            if str(it.get("cp_media_youtube")) == "1": ch.append("유튜브")
            if str(it.get("cp_media_clip")) == "1": ch.append("클립")
            if str(it.get("cp_media_tiktok")) == "1": ch.append("틱톡")
            ctype = map_generic_type(it.get("cp_type"))
            subj = (it.get("cp_subject") or "").strip()
            regions = regions_from_text(subj)
            if not regions and ("배송" in "".join(ctype) or "구매" in "".join(ctype) or "기자" in "".join(ctype)):
                regions = ["재택"]
            pt = to_int(it.get("cp_point")) or 0
            ptxt = (it.get("cp_point_text") or "").strip()
            if pt > 0:
                reward_text = fmt_points(pt)
            elif ptxt and ptxt not in ("최대 0P", "0P"):
                reward_text = ptxt
            else:
                reward_text = "0P"
            out.append(mk(
                src, site, cid, title=subj,
                url=f"https://assaview.co.kr/campaign.php?cp_id={cid}",
                image=urljoin("https://assaview.co.kr/", (it.get("cp_img") or "").lstrip("./")),
                channels=ch, types=ctype, regions=regions,
                reward=pt, rewardText=reward_text,
                offer=it.get("cp_opt_name") or it.get("cp_opt_text") or "",
                applicants=to_int(it.get("cp_order")), recruit=to_int(it.get("cp_recruit")),
                deadline=deadline, alwaysOpen=always,
            ))
        if str(d.get("last_page")) == "1":
            break
    log(f"  assaview total={len(out)}", verbose)
    return clean_dedup(out)


def crawl_modootogether(verbose=False):
    """모두모여체험단 — 공개 JSON 목록에서 모집중(cp_day != 모집마감)만 추림."""
    src, site = "modootogether", "모두모여체험단"
    out = []
    pages_plan = [("cp_order", p) for p in range(1, 11)] + [("cp_id", p) for p in range(1, 4)]
    for orderby, page in pages_plan:
        d = http_json("https://modootogether.com/campaign_list.php",
                      params={"json": "list", "page": page, "orderby": orderby},
                      referer="https://modootogether.com/campaign_list.php",
                      headers={"X-Requested-With": "XMLHttpRequest"}, sleep=0.1)
        if not d:
            continue
        for it in (d.get("list") or []):
            if it.get("cp_day") == "모집마감":
                continue
            cid = it.get("cp_id")
            subj = (it.get("cp_subject") or "").strip()
            ctype = map_generic_type(it.get("cp_type"))
            ch = []
            if str(it.get("cp_media_blog")) == "1": ch.append("블로그")
            if str(it.get("cp_media_instagram")) == "1": ch.append("인스타그램")
            if str(it.get("cp_media_youtube")) == "1": ch.append("유튜브")
            deadline, always = parse_deadline_text(it.get("cp_day"))
            if is_expired(deadline):
                continue
            regions = regions_from_text(subj)
            if not regions and any(k in "".join(ctype) for k in ("배송", "구매", "기자")):
                regions = ["재택"]
            pt = to_int(it.get("cp_point")) or 0
            out.append(mk(
                src, site, cid, title=subj,
                url=f"https://modootogether.com/campaign.php?cp_id={cid}",
                image=urljoin("https://modootogether.com/", (it.get("cp_img") or "").lstrip("./")),
                channels=ch, types=ctype, regions=regions,
                reward=pt, rewardText=fmt_points(pt),
                offer=it.get("cp_description") or "",
                applicants=to_int(it.get("cp_order")), recruit=to_int(it.get("cp_recruit")),
                deadline=deadline, alwaysOpen=always,
            ))
    log(f"  modootogether total={len(out)}", verbose)
    return clean_dedup(out)


def _cms_crawl(source, site, endpoint, detail, img_base, params, max_pages=30, verbose=False):
    """reviewwave / bloglab 공용(같은 CMS의 campaign_list.php?json=list)."""
    out = []
    for page in range(1, max_pages + 1):
        q = dict(params); q["page"] = page
        d = http_json(endpoint, params=q, referer=endpoint,
                      headers={"X-Requested-With": "XMLHttpRequest"}, sleep=0.1)
        if not d:
            break
        lst = d.get("list") or []
        if not lst:
            break
        for it in lst:
            cid = it.get("cp_id")
            subj = (it.get("cp_subject") or "").strip()
            ctype = map_generic_type(it.get("cp_type"))
            ch = []
            for flag, name in (("cp_media_blog", "블로그"), ("cp_media_instagram", "인스타그램"),
                               ("cp_media_youtube", "유튜브"), ("cp_media_clip", "클립"),
                               ("cp_media_reels", "릴스"), ("cp_media_tiktok", "틱톡")):
                if str(it.get(flag)) == "1":
                    ch.append(name)
            desc = (it.get("cp_description") or "")
            if not ch:
                ch = channel_from_media_text(desc)
            deadline, always = parse_deadline_text(it.get("cp_day"))
            if is_expired(deadline):
                continue
            regions = regions_from_text(subj)
            if not regions and any(k in "".join(ctype) for k in ("배송", "구매", "기자")):
                regions = ["재택"]
            pt = to_int(it.get("cp_point")) or 0
            out.append(mk(
                source, site, cid, title=subj,
                url=f"{detail}{cid}",
                image=urljoin(img_base, (it.get("cp_img") or "").lstrip("./")),
                channels=ch, types=ctype, regions=regions,
                reward=pt, rewardText=fmt_points(pt),
                offer=desc,
                applicants=to_int(it.get("cp_order")), recruit=to_int(it.get("cp_recruit")),
                deadline=deadline, alwaysOpen=always,
            ))
        if str(d.get("last_page")) == "1":
            break
    log(f"  {source} total={len(out)}", verbose)
    return clean_dedup(out)


def crawl_ringble(verbose=False):
    """링블 — Next.js SSR 카테고리 목록(/category/{id}?page=N)."""
    src, site = "ringble", "링블"
    out = []
    cats = {832: "방문", 829: "제품", 1048: "구매평", 834: "기자단"}
    for cid, kind in cats.items():
        for page in range(1, 8):
            r = http_get(f"https://www.ringble.co.kr/category/{cid}", params={"page": page},
                         sleep=0.15)
            if r is None:
                break
            doc = LH.fromstring(r.text)
            cards = doc.xpath("//a[contains(@class,'rn-k')]")
            if not cards:
                break
            for a in cards:
                href = a.get("href") or ""
                m = re.search(r"/campaign/(\d+)", href)
                if not m:
                    continue
                cid_num = m.group(1)
                title_el = a.xpath(".//h3")
                title = title_el[0].text_content().strip() if title_el else ""
                media_el = a.xpath(".//*[contains(@class,'rn-media')]")
                media = media_el[0].text_content().strip() if media_el else ""
                kind_el = a.xpath(".//*[contains(@class,'rn-kind')]")
                kind_txt = kind_el[0].text_content().strip() if kind_el else kind
                offer_el = a.xpath(".//*[contains(@class,'rn-o')]")
                offer = offer_el[0].text_content().strip() if offer_el else ""
                due_el = a.xpath(".//*[contains(@class,'rn-due')]")
                due = due_el[0].text_content().strip() if due_el else ""
                got_el = a.xpath(".//*[contains(@class,'rn-got')]")
                got = got_el[0].text_content().strip() if got_el else ""
                pt_el = a.xpath(".//*[contains(@class,'rn-pt')]")
                pt_txt = pt_el[0].text_content().strip() if pt_el else ""
                img_el = a.xpath(".//img")
                img = ""
                if img_el:
                    src_attr = img_el[0].get("src") or ""
                    src_attr = re.sub(r"([?&])w=\d+", r"\g<1>w=384", src_attr)
                    img = urljoin("https://www.ringble.co.kr", src_attr) if src_attr else ""
                channels = channel_from_media_text(media)
                types = map_generic_type(kind_txt or kind)
                deadline, always = parse_deadline_text(due)
                if is_expired(deadline):
                    continue
                reg = regions_from_text(title)
                if not reg and any(k in kind_txt for k in ("제품", "구매평", "기자단")):
                    reg = ["재택"]
                mm = re.search(r"신청\s*([\d,]+)\s*/\s*([\d,]+)", got)
                applicants = to_int(mm.group(1)) if mm else None
                recruit = to_int(mm.group(2)) if mm else None
                if recruit is None:
                    mm2 = re.search(r"/([\d,]+)\s*명", got)
                    recruit = to_int(mm2.group(1)) if mm2 else None
                reward = None
                if pt_txt:
                    reward = to_int(pt_txt)
                out.append(mk(
                    src, site, cid_num, title=title,
                    url=f"https://www.ringble.co.kr/campaign/{cid_num}",
                    image=img, channels=channels, types=types, regions=reg,
                    reward=reward, rewardText=fmt_points(reward) if reward else "",
                    offer=offer, applicants=applicants, recruit=recruit,
                    deadline=deadline, alwaysOpen=always,
                ))
            if len(cards) < 20:
                break
    log(f"  ringble total={len(out)}", verbose)
    return clean_dedup(out)


def crawl_brandazine(verbose=False):
    """브랜더진 — SSR 목록 + 상세 페이지(채널·제공방식·협업비·마감일)."""
    src, site = "brandazine", "브랜더진"
    items = []
    for page in range(1, 8):
        r = http_get("https://promo.bzine.co/campaigns", params={"page": page}, sleep=0.15)
        if r is None:
            break
        doc = LH.fromstring(r.text)
        cards = doc.xpath("//a[starts-with(@href,'/campaigns/')]")
        added = 0
        for a in cards:
            href = a.get("href") or ""
            if not re.match(r"^/campaigns/[^/?]+$", href):
                continue
            h3 = a.xpath(".//h3")
            p = a.xpath(".//p")
            img = a.xpath(".//img")
            brand = p[0].text_content().strip() if p else ""
            title = h3[0].text_content().strip() if h3 else ""
            image = img[0].get("src") if img else ""
            items.append({"path": href, "brand": brand, "title": title, "image": image or ""})
            added += 1
        if added == 0:
            break
    # dedupe by path
    uniq = {}
    for it in items:
        uniq[it["path"]] = it
    items = list(uniq.values())

    def fetch_detail(it):
        try:
            r = http_get("https://promo.bzine.co" + it["path"], sleep=0.05, retries=2)
            if r is None:
                return None
            doc = LH.fromstring(r.text)
            for s in doc.xpath("//script|//style|//noscript"):
                s.getparent().remove(s)
            text = re.sub(r"\s+", " ", doc.text_content()).strip()
            m_slug = it["path"].rsplit("/", 1)[-1]
            # 상태/마감일
            deadline = None
            m = re.search(r"모집 중\s*·\s*(20\d{2})년\s*(\d{1,2})월\s*(\d{1,2})일\s*마감", text)
            if not m:
                m = re.search(r"(20\d{2})년\s*(\d{1,2})월\s*(\d{1,2})일\s*마감\s*\(D-", text)
            if m:
                deadline = f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
            # 채널·콘텐츠
            channel_txt = ""
            m = re.search(r"채널·콘텐츠\s*(.+?)\s*제공 방식", text)
            if m: channel_txt = m.group(1)
            # 제공 방식
            provide_txt = ""
            m = re.search(r"제공 방식\s*(.+?)\s*협업비", text)
            if m: provide_txt = m.group(1)
            # 협업비
            reward_txt = ""
            m = re.search(r"협업비\s*(.+?)\s*2차 활용", text)
            if not m:
                m = re.search(r"협업비\s*(.+?)\s*모집 기간", text)
            if m: reward_txt = m.group(1)
            reward = None
            mm = re.search(r"(\d[\d,]*)\s*만\s*원", reward_txt)
            if mm:
                reward = int(mm.group(1).replace(",", "")) * 10000
            else:
                mm = re.search(r"(\d[\d,]*)\s*원", reward_txt)
                if mm:
                    reward = int(mm.group(1).replace(",", ""))
            if reward is None and ("제공" in provide_txt or "제품" in provide_txt):
                reward = 0
            # 제공 상품
            offer = ""
            m = re.search(r"제공 상품\s*\d+개\s*(.+?)\s*지원 방법", text)
            if m: offer = m.group(1)
            if not offer:
                offer = provide_txt or it.get("brand") or ""
            # 채널
            ch = []
            if "릴스" in channel_txt: ch.append("릴스")
            if "인스타" in channel_txt: ch.append("인스타그램")
            if "유튜브" in channel_txt or "쇼츠" in channel_txt: ch.append("유튜브")
            if "틱톡" in channel_txt: ch.append("틱톡")
            if "클립" in channel_txt: ch.append("클립")
            if "블로그" in channel_txt: ch.append("블로그")
            types = []
            if "방문" in provide_txt or "방문" in text[:400]:
                types.append("방문형")
            if "제품" in provide_txt or "제공" in provide_txt:
                types.append("배송형")
            if "기자단" in channel_txt or "기자단" in text[:400]:
                types.append("기자단")
            regions = ["재택"] if "배송형" in types else ["전국"]
            reward_text = ""
            if reward:
                reward_text = f"{reward:,}원"
            elif "제안" in reward_txt:
                reward_text = "협업비 제안"
            elif reward == 0:
                reward_text = "제품 제공"
            return mk(
                src, site, m_slug, title=it["title"],
                url="https://promo.bzine.co" + it["path"],
                image=it["image"],
                channels=ch, types=types, regions=regions,
                reward=reward, rewardText=reward_text,
                offer=offer,
                applicants=None, recruit=None,
                deadline=deadline, alwaysOpen=False,
            )
        except Exception:
            log("  brandazine detail error: " + traceback.format_exc(limit=1), verbose)
            return None

    out = []
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(fetch_detail, it) for it in items]
        for f in as_completed(futs):
            res = f.result()
            if res:
                out.append(res)
    log(f"  brandazine list={len(items)} out={len(out)}", verbose)
    return clean_dedup(out)


def crawl_dinnerqueen(verbose=False):
    """디너의여왕 — /taste SSR + /taste/taste_list AJAX(JSON {layout})."""
    src, site = "dinnerqueen", "디너의여왕"
    seen = {}

    def parse_cards(html_text):
        doc = LH.fromstring(html_text)
        cards = doc.xpath("//div[contains(@class,'qz-dq-card') and contains(@class,'campaign')]")
        new = 0
        for c in cards:
            a = c.xpath(".//a[contains(@class,'qz-dq-card__link')]")
            if not a:
                continue
            href = a[0].get("href") or ""
            m = re.search(r"/taste/(\d+)", href)
            if not m:
                continue
            did = m.group(1)
            if did in seen:
                continue
            img = c.xpath(".//img/@src")
            title_attr = a[0].get("title") or ""
            title_txt_el = c.xpath(".//p[contains(@class,'qz-body2-kr')]")
            title_txt = title_txt_el[0].text_content().strip() if title_txt_el else title_attr
            # [지역][프리미엄][릴스] 이름 → 태그 분리
            tags = re.findall(r"\[([^\[\]]{1,20})\]", title_txt)
            clean_title = re.sub(r"\[[^\[\]]{1,20}\]", "", title_txt).strip() or title_attr
            desc_el = c.xpath(".//p[contains(@class,'color-placeholder')]")
            desc = desc_el[0].text_content().strip() if desc_el else ""
            dday_el = c.xpath(".//*[contains(@class,'dday')]")
            dday = re.sub(r"\s+", " ", dday_el[0].text_content()).strip() if dday_el else ""
            apply_el = c.xpath(".//*[contains(@class,'apply_badge')]")
            apply_txt = re.sub(r"\s+", " ", apply_el[0].text_content()).strip() if apply_el else ""
            point_el = c.xpath(".//*[contains(@class,'point_badge')]")
            pt_txt = point_el[0].text_content() if point_el else ""
            # 프리미엄 오버레이(+30,000P 적립)
            overlay = c.xpath(".//div[contains(@class,'qz-dq-card__premium-overlay')]")
            ov_txt = overlay[0].text_content() if overlay else ""
            pt = None
            pts = []
            for t in (pt_txt, ov_txt):
                mm = re.search(r"\+\s*([\d,]+)\s*P", t)
                if mm:
                    pts.append(int(mm.group(1).replace(",", "")))
            if pts:
                pt = max(pts)
            # 채널/유형/지역
            ch = []
            for t in tags:
                if "릴스" in t: ch.append("릴스")
                elif "클립" in t: ch.append("클립")
                elif "영상" in t: ch.append("유튜브")
            ctype = []
            tag_join = "|".join(tags)
            if "배송" in tag_join:
                ctype.append("배송형")
            elif "기자단" in tag_join:
                ctype.append("기자단")
            elif "페이백" in tag_join:
                ctype.append("구매평")
            else:
                ctype.append("방문형")
            if not ch:
                ch = ["블로그"]
            reg = []
            for t in tags:
                if "전국" in t:
                    reg = ["전국"]; break
                for name, pat in SIDO_PATTERNS:
                    if re.search(pat, t) and name not in reg:
                        reg.append(name)
            if not reg and "배송형" in ctype:
                reg = ["재택"]
            deadline, always = parse_deadline_text(dday)
            if is_expired(deadline):
                continue
            mm = re.search(r"신청\s*([\d,]+)\s*/\s*([\d,]+)", apply_txt)
            applicants = int(mm.group(1).replace(",", "")) if mm else None
            recruit = int(mm.group(2).replace(",", "")) if mm else None
            seen[did] = mk(
                src, site, did, title=clean_title,
                url=f"https://dinnerqueen.net/taste/{did}",
                image=(img[0] if img else ""),
                channels=ch, types=ctype, regions=reg,
                reward=pt, rewardText=fmt_points(pt) if pt else "",
                offer=desc, applicants=applicants, recruit=recruit,
                deadline=deadline, alwaysOpen=always,
            )
            new += 1
        return new

    r = http_get("https://dinnerqueen.net/taste", sleep=0.2)
    if r is not None:
        parse_cards(r.text)
    for page in range(2, 25):
        j = http_json("https://dinnerqueen.net/taste/taste_list",
                      params={"ct": "", "area1": "전국", "page": page},
                      referer="https://dinnerqueen.net/taste",
                      headers={"X-Requested-With": "XMLHttpRequest"}, sleep=0.15)
        if not j or not j.get("layout"):
            break
        if parse_cards(j["layout"]) == 0:
            break
    log(f"  dinnerqueen total={len(seen)}", verbose)
    return clean_dedup(list(seen.values()))


def crawl_mrblog(verbose=False):
    """미블 — 홈 카드만 수집(상세/목록은 로그인 필요)."""
    src, site = "mrblog", "미블"
    r = http_get("https://www.mrblog.net/", sleep=0.2)
    if r is None:
        return []
    doc = LH.fromstring(r.text)
    out = []
    for a in doc.xpath("//a[contains(@class,'campaign_item')]"):
        href = a.get("href") or ""
        m = re.search(r"/campaigns/(\d+)", href)
        if not m:
            continue
        mid = m.group(1)
        subject_el = a.xpath(".//*[contains(@class,'subject')]")
        desc_el = a.xpath(".//*[contains(@class,'desc')]")
        area_el = a.xpath(".//*[contains(@class,'area')]")
        dday_el = a.xpath(".//*[contains(@class,'d_day')]")
        cnt_el = a.xpath(".//*[contains(@class,'count')]")
        img = a.xpath(".//img/@src")
        title = subject_el[0].text_content().strip() if subject_el else ""
        desc = re.sub(r"\s+", " ", desc_el[0].text_content()).strip() if desc_el else ""
        area = re.sub(r"\s+", " ", area_el[0].text_content()).strip() if area_el else ""
        dday = re.sub(r"\s+", " ", dday_el[0].text_content()).strip() if dday_el else ""
        cnt = re.sub(r"\s+", " ", cnt_el[0].text_content()).strip() if cnt_el else ""
        sns_cls = " ".join(x.get("class", "") for x in a.xpath(".//*[contains(@class,'sns_icon')]"))
        ch = []
        if "blog" in sns_cls: ch.append("블로그")
        if "insta" in sns_cls: ch.append("인스타그램")
        if "youtube" in sns_cls: ch.append("유튜브")
        if "clip" in sns_cls: ch.append("클립")
        if not ch:
            ch = ["블로그"]
        regs = regions_from_free_text(area)
        types = ["방문형"] if "배송" not in desc else ["배송형"]
        deadline, always = parse_deadline_text(dday)
        if dday == "D-Day":
            deadline = TODAY.isoformat()
        if is_expired(deadline):
            continue
        mm = re.search(r"신청\s*([\d,]+)\s*명", cnt)
        applicants = int(mm.group(1).replace(",", "")) if mm else None
        mm = re.search(r"모집\s*([\d,]+)\s*명", cnt)
        recruit = int(mm.group(1).replace(",", "")) if mm else None
        out.append(mk(
            src, site, mid, title=title,
            url=f"https://www.mrblog.net/campaigns/{mid}",
            image=(img[0] if img else ""),
            channels=ch, types=types, regions=regs,
            reward=None, rewardText="",
            offer=desc, applicants=applicants, recruit=recruit,
            deadline=deadline, alwaysOpen=always,
        ))
    log(f"  mrblog total={len(out)}", verbose)
    return clean_dedup(out)


def crawl_inpock(verbose=False):
    """인포크딜(릴스타) — Next.js __NEXT_DATA__ JSON."""
    src, site = "inpock", "인포크딜"
    out = []
    r = http_get("https://link.inpock.co.kr/admin/offer/public/campaign/official", sleep=0.2)
    if r is None:
        return []
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', r.text, re.S)
    if not m:
        return []
    try:
        d = json.loads(m.group(1))
        lst = d["props"]["pageProps"]["initialCampaignList"]["results"]
    except Exception:
        return []
    for it in lst:
        if (it.get("status") or "").upper() != "RECRUITING":
            continue
        deadline = iso_to_kst_date(it.get("recruitment_close_at"))
        if is_expired(deadline):
            continue
        cid = it.get("id")
        reward = to_int(it.get("reward_amount"))
        out.append(mk(
            src, site, cid,
            title=f"[{it.get('brand_name')}] {it.get('name')}".strip(),
            url=f"https://link.inpock.co.kr/admin/offer/public/campaign/official/{cid}",
            image=it.get("product_image_url") or "",
            channels=["릴스"], types=["배송형"], regions=["재택"],
            reward=reward, rewardText=(f"{reward:,}원" if reward else ""),
            offer=it.get("brand_name") or "",
            applicants=to_int(it.get("application_count")),
            recruit=to_int(it.get("recruitment_count")),
            deadline=deadline,
        ))
    log(f"  inpock total={len(out)}", verbose)
    return clean_dedup(out)


CRAWLERS = {
    "reviewnote": crawl_reviewnote,
    "ringble": crawl_ringble,
    "brandazine": crawl_brandazine,
    "dinnerqueen": crawl_dinnerqueen,
    "assaview": crawl_assaview,
    "reviewwave": crawl_reviewwave,
    "bloglab": crawl_bloglab,
    "modootogether": crawl_modootogether,
    "mrblog": crawl_mrblog,
    "inpock": crawl_inpock,
}

SITE_META = {
    "reviewnote": "리뷰노트", "ringble": "링블", "brandazine": "브랜더진", "dinnerqueen": "디너의여왕",
    "assaview": "아싸뷰", "reviewwave": "리뷰웨이브", "bloglab": "블로그랩", "modootogether": "모두모여체험단",
    "mrblog": "미블", "inpock": "인포크딜",
}


def main():
    ap = argparse.ArgumentParser(description="체험단 통합 수집기")
    ap.add_argument("--only", default="", help="쉼표로 구분한 사이트 key만 수집 (예: reviewnote,ringble)")
    ap.add_argument("--out", default=DEFAULT_OUT, help="출력 JSON 경로")
    ap.add_argument("--workers", type=int, default=4, help="사이트별 병렬 수집 수")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    keys = [k.strip() for k in args.only.split(",") if k.strip()] or list(CRAWLERS.keys())
    for k in keys:
        if k not in CRAWLERS:
            print(f"unknown site key: {k} (available: {', '.join(CRAWLERS)})", file=sys.stderr)
            sys.exit(2)

    started = time.time()
    results = {}
    errors = {}
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
        futs = {ex.submit(CRAWLERS[k], args.verbose): k for k in keys}
        for f in as_completed(futs):
            k = futs[f]
            t0 = time.time()
            try:
                items = f.result()
                results[k] = items
                print(f"[ok] {k:14} {len(items):>5}건  ({time.time()-t0:.1f}s)", flush=True)
            except Exception as e:
                errors[k] = f"{type(e).__name__}: {e}"
                results[k] = []
                print(f"[err] {k:14} {errors[k]}", flush=True)
                if args.verbose:
                    traceback.print_exc()

    # firstSeen merge with previous data
    prev = {}
    out_path = args.out
    if os.path.exists(out_path):
        try:
            old = json.load(open(out_path, encoding="utf-8"))
            for it in old.get("campaigns", []):
                if it.get("id") and it.get("firstSeen"):
                    prev[it["id"]] = it["firstSeen"]
        except Exception:
            pass
    now_iso = datetime.now(KST).isoformat(timespec="seconds")

    campaigns = []
    sources = []
    for k in keys:
        items = results.get(k, [])
        for it in items:
            it["firstSeen"] = prev.get(it["id"], now_iso)
            campaigns.append(it)
        sources.append({
            "id": k, "name": SITE_META.get(k, k), "count": len(items),
            "ok": k not in errors, "error": errors.get(k),
        })

    # stable order: deadline asc (None last), then site, then id
    campaigns.sort(key=lambda c: (c["deadline"] is None, c["deadline"] or "9999-12-31", c["source"], c["id"]))

    doc = {
        "generatedAt": now_iso,
        "today": TODAY.isoformat(),
        "total": len(campaigns),
        "sources": sources,
        "campaigns": campaigns,
    }
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as fp:
        json.dump(doc, fp, ensure_ascii=False, separators=(",", ":"))
    size_kb = os.path.getsize(out_path) / 1024
    print(f"\nSaved {out_path}: {len(campaigns)} campaigns, {size_kb:.1f} KB, {time.time()-started:.1f}s")
    for s in sources:
        print(f"  - {s['name']:<10} {s['count']:>5}건" + ("" if s["ok"] else f"  (ERROR: {s['error']})"))


if __name__ == "__main__":
    main()
