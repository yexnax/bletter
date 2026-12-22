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
import html as HTML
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
CHANNEL_ORDER = ["블로그", "인스타그램", "릴스", "유튜브", "틱톡", "클립", "구매평", "샤오홍슈"]
TYPE_ORDER = ["방문형", "배송형", "기자단", "구매평", "기타"]
CATEGORY_ORDER = ["뷰티", "패션", "맛집·카페", "헤어·뷰티샵", "숙박·여행", "건강·운동", "라이프·가전", "기타"]
REWARD_KINDS = ["원고료 확정", "원고료 제안 가능", "제공형"]
# reward 숫자의 단위 — 현금 원고료("원") · 포인트("P") · 제공내역 가치("가치")를 섞지 않는다.
REWARD_UNITS = ["원", "P", "가치"]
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


def http_post_json(url, json_body=None, data=None, referer=None, timeout=20, retries=3, sleep=0.15, headers=None):
    """Polite POST returning parsed JSON (or None) with retry/backoff."""
    h = dict(HEADERS)
    if referer:
        h["Referer"] = referer
    if headers:
        h.update(headers)
    last_err = None
    for attempt in range(retries):
        try:
            r = SESSION.post(url, json=json_body, data=data, headers=h, timeout=timeout)
            if r.status_code == 429:
                time.sleep(min(60, 3 + attempt * 4))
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
            try:
                return r.json()
            except Exception:
                return None
        except Exception as e:
            last_err = f"{type(e).__name__}: {e}"
            time.sleep(1.2 + attempt * 1.2)
    log(f"  [fail-post] {url} -> {last_err}")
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


def reward_unit(reward_kind, reward, reward_text):
    """reward 숫자의 의미를 단위로 분리한다.
    - 제공형의 금액은 제품·서비스 가치 → "가치"
    - 원고료 확정 중 표시 문자열에 P·포인트면 "P", 원이면 "원"
    """
    if not reward or reward <= 0:
        return ""
    if reward_kind == "제공형":
        return "가치"
    if reward_kind == "원고료 제안 가능":
        return ""
    rt = str(reward_text or "")
    if "P" in rt or "포인트" in rt:
        return "P"
    if "원" in rt:
        return "원"
    return "P"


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
    m = re.fullmatch(r"D\s*[-–—]\s*(\d+)", t)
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


# 시·군·구·권역 → 시·도 매핑
#  - [대괄호]·괄호 안: 시·도 없이 시·군·권역만 있어도 인정 ('[용인시/동백동]', '[강남]')
#  - 문장 전체: 경계(공백·구두점)나 행정 접미사(시/군/구/동/역/점…)가 붙은 경우만 인정
CITY_TO_SIDO = {
    # 서울 권역·구
    "강남": "서울", "서초": "서울", "송파": "서울", "잠실": "서울", "마포": "서울", "홍대": "서울",
    "합정": "서울", "연남": "서울", "성수": "서울", "건대": "서울", "종로": "서울", "명동": "서울",
    "여의도": "서울", "영등포": "서울", "신촌": "서울", "이태원": "서울", "압구정": "서울", "청담": "서울",
    "논현": "서울", "삼성": "서울", "선릉": "서울", "역삼": "서울", "을지로": "서울", "광화문": "서울",
    "구로": "서울", "강서": "서울", "노원": "서울", "왕십리": "서울", "잠원": "서울", "가로수길": "서울",
    "신사": "서울", "한남": "서울", "용산": "서울", "혜화": "서울", "대학로": "서울", "공덕": "서울",
    "상암": "서울", "목동": "서울", "천호": "서울", "노량진": "서울", "신림": "서울", "사당": "서울",
    "방배": "서울", "교대": "서울", "양재": "서울", "도곡": "서울", "대치": "서울", "개포": "서울",
    "문정": "서울", "반포": "서울", "동대문": "서울", "성신여대": "서울", "숙대": "서울", "충무로": "서울",
    "약수": "서울", "옥수": "서울", "금호": "서울", "홍제": "서울", "북촌": "서울", "서촌": "서울",
    "연희": "서울", "망원": "서울", "상수": "서울", "이대": "서울", "뚝섬": "서울", "서울숲": "서울",
    "코엑스": "서울", "더현대": "서울", "익선": "서울", "현대백화점 본점": "서울", "현대백화점본점": "서울",
    "신당": "서울", "회기": "서울", "청량리": "서울", "중랑": "서울", "송리단길": "서울", "서울대입구": "서울",
    # 경기
    "수원": "경기", "성남": "경기", "용인": "경기", "고양": "경기", "부천": "경기", "안산": "경기",
    "안양": "경기", "화성": "경기", "평택": "경기", "남양주": "경기", "시흥": "경기", "파주": "경기",
    "김포": "경기", "의정부": "경기", "하남": "경기", "오산": "경기", "이천": "경기", "안성": "경기",
    "포천": "경기", "양주": "경기", "구리": "경기", "여주": "경기", "과천": "경기", "군포": "경기",
    "의왕": "경기", "동두천": "경기", "양평": "경기", "가평": "경기", "연천": "경기", "분당": "경기",
    "판교": "경기", "광교": "경기", "일산": "경기", "동탄": "경기", "수지": "경기", "죽전": "경기",
    "현대백화점 코오드": "경기", "현대백화점코오드": "경기",   # 코오드 1호점 = 현대백화점 판교점 B1
    "기흥": "경기", "운정": "경기", "탄현": "경기", "별내": "경기", "다산": "경기",
    # 인천
    "송도": "인천", "청라": "인천", "검단": "인천", "부평": "인천", "계양": "인천", "구월": "인천",
    "주안": "인천", "연수": "인천", "영종": "인천", "강화": "인천",
    # 부산
    "해운대": "부산", "서면": "부산", "광안리": "부산", "광안": "부산", "수영": "부산", "사상": "부산",
    "기장": "부산", "동래": "부산", "연제": "부산", "부산진": "부산", "금정": "부산",
    "남포": "부산", "전포": "부산", "영도": "부산", "센텀": "부산",
    # 대구·대전·광주·울산·세종
    "달서": "대구", "수성": "대구", "동성로": "대구", "반월당": "대구", "동대구": "대구",
    "유성": "대전", "봉명동": "대전", "은행동": "대전", "세종시": "세종",
    "상무지구": "광주",
    # 강원
    "춘천": "강원", "원주": "강원", "강릉": "강원", "속초": "강원", "양양": "강원", "평창": "강원",
    "홍천": "강원", "정선": "강원", "동해": "강원", "삼척": "강원",
    # 충북·충남
    "청주": "충북", "충주": "충북", "제천": "충북",
    "천안": "충남", "아산": "충남", "서산": "충남", "태안": "충남", "당진": "충남", "논산": "충남",
    "공주": "충남", "보령": "충남",
    # 전북·전남
    "전주": "전북", "익산": "전북", "군산": "전북", "남원": "전북",
    "여수": "전남", "순천": "전남", "목포": "전남", "광양": "전남", "나주": "전남",
    # 경북·경남
    "포항": "경북", "경주": "경북", "김천": "경북", "구미": "경북", "안동": "경북",
    "창원": "경남", "김해": "경남", "양산": "경남", "진주": "경남", "거제": "경남", "통영": "경남",
    # 제주
    "서귀포": "제주", "제주시": "제주", "애월": "제주", "성산": "제주", "중문": "제주", "함덕": "제주",
    "노형": "제주", "월정리": "제주",
}

# 문장 전체 스캔에서 오탐이 나기 쉬운 단어 — 행정 접미사가 붙거나 대괄호 안일 때만 인정
RISKY_AREA_WORDS = {"이천", "양산", "안성", "여주", "구리", "사상", "동해", "공주", "부산", "대구",
                    "광주", "세종", "대전", "경기", "울산", "수영", "삼성", "교대", "신당", "상수",
                    "회기", "다산", "수지", "강화", "연수", "구월", "정선", "구미", "분당", "중문",
                    "양주", "오산", "약수", "옥수", "금호", "수성", "유성", "기장", "영도", "시흥",
                    "화성", "서면", "양양", "원주", "진주", "평창"}
AREA_SUFFIXES = ("특별시", "광역시", "특별자치시", "특별자치도", "시", "군", "구", "동", "읍", "면",
                 "역", "점", "지점", "대로", "길", "입구")
AREA_BRANCH_SUFFIXES = ("본점", "지점", "점", "역", "동", "구", "시", "읍", "면")
AREA_BOUNDARY = set(" \t\n\r·/,.;:|])}~-+('\"")
REAL_SIDO = {name for name, _ in SIDO_PATTERNS}


def _area_match_ok(city, after, bracket=False):
    """지역명 뒤 문맥이 대략 장소 표기인지 판별.
    - 공백·구두점·끝: 안전한 단어는 인정, 위험 단어(RISKY)는 불인정
    - 행정 접미사(시/군/구/동/역/점…): 인정 (예: '양산시', '성수동')
    - 같은 토큰이 지점·역으로 끝나는 경우: 인정 (예: '안성공도점', '안양비산점')
    - 대괄호 안: 위 규칙을 좀 더 너그럽게 인정"""
    if after == "" or after[:1] in AREA_BOUNDARY:
        return bracket or city not in RISKY_AREA_WORDS
    if city == "평창" and after.startswith("동"):
        return False  # '평창동'은 서울 종로구 평창동
    if city not in RISKY_AREA_WORDS and (after.startswith("에서") or after.startswith("에는")):
        return True  # '성수에서', '홍대에는'
    if after.startswith(AREA_SUFFIXES):
        return True
    tok = re.split(r"[\s·/,.;:|()\[\]{}~+\-]", after, 1)[0]
    if len(tok) <= 6 and tok.endswith(AREA_BRANCH_SUFFIXES):
        return True
    return False


def _is_hangul(ch):
    return bool(ch) and "가" <= ch <= "힣"


def _cities_in(piece, bracket=False, allowed_sidos=None):
    """조각에서 시·군·구·권역명을 찾아 시·도 목록으로 반환.
    - 지역명은 단어 경계에서 시작해야 한다('가수원점'의 '수원', '천안성성점'의 '안성' 오탐 방지)
    - allowed_sidos 가 주어지면 그 시·도만 인정한다(이미 시·도가 명시된 텍스트에서 동명 지명 오탐 방지)"""
    out = []
    for city, sido in CITY_TO_SIDO.items():
        if allowed_sidos is not None and sido not in allowed_sidos:
            continue
        idx = piece.find(city)
        ok = False
        while idx >= 0:
            if idx == 0 or not _is_hangul(piece[idx - 1]):
                after = piece[idx + len(city):]
                if _area_match_ok(city, after, bracket=bracket):
                    ok = True
                elif bracket and after and _is_hangul(after[0]) and city not in RISKY_AREA_WORDS:
                    # '[송파문정]'처럼 같은 시·도의 동네 이름이 붙어 쓴 표기만 인정
                    # ('[해운대달맞이빵 분당점]' 같은 브랜드명 오탐 방지)
                    if any(s2 == sido and after.startswith(c2) for c2, s2 in CITY_TO_SIDO.items()):
                        ok = True
            idx = piece.find(city, idx + len(city))
        if ok and sido not in out:
            out.append(sido)
    return out


SIDO_BAD_NEXT = {
    "부산": ("물",), "대구": ("경", "보", "간", "장", "치", "매", "도", "모", "분"),
    "광주": ("리",), "세종": ("대", "왕", "학"), "대전": ("환", "쟁", "제"),
    "경기": ("장", "력", "감", "일", "성", "기", "운", "수", "화", "분", "예", "치"),
}


def _sido_match_ok(text, m, name):
    """시·도 이름 매치가 실제 지역명인지 검사 — 앞 글자가 한글이면 다른 단어의 일부로 본다('해운대구'의 '대구')."""
    pre = text[max(0, m.start() - 1):m.start()]
    if pre and "가" <= pre <= "힣":
        return False
    nxt = text[m.end():m.end() + 1]
    if name in SIDO_BAD_NEXT and nxt in SIDO_BAD_NEXT[name]:
        return False
    if name == "광주" and text[max(0, m.start() - 4):m.start()].replace(" ", "").endswith("경기"):
        return False  # '경기광주'는 경기도 광주시
    return True


def _regions_in_piece(b):
    """한 조각([...] 안 또는 문장 전체)에서 시·도를 뽑는다."""
    out = []
    b = (b or "").strip()
    if not b:
        return out
    if "전국" in b or "온라인" in b:
        out.append("전국")
    if "재택" in b or "비대면" in b or "택배" in b:
        out.append("재택")
    # 종합 태그 '전남광주' (ringble 등) — 앞 글자에 막혀 광주가 빠지지 않게
    if "전남광주" in b:
        out.append("전남")
        out.append("광주")
    for name, pat in SIDO_PATTERNS:
        if any(_sido_match_ok(b, m, name) for m in re.finditer(pat, b)):
            if name not in out:
                out.append(name)
    # 시·도가 이미 있으면 시·군·구 이름은 보지 않는다('[서울시/성산동]'의 '성산'을 제주로 오탐 방지)
    if not any(x in REAL_SIDO for x in out):
        for sido in _cities_in(b, bracket=True):
            if sido not in out:
                out.append(sido)
    # '지역 택일: 서울/원주/청주/광주/대구'처럼 구분자로 나열한 복수 지역 표기 — 나열된 도시도 함께 인정
    if any(sep in b for sep in "/·,|"):
        for tok in re.split(r"[/·,|]", b):
            tok = tok.split(":")[-1].strip()
            if tok in CITY_TO_SIDO and CITY_TO_SIDO[tok] not in out:
                out.append(CITY_TO_SIDO[tok])
    return out


def regions_from_text(text):
    """제목의 [대괄호]·【】·(괄호) 안에서 시·도/권역을 찾는다(브랜드명 오탐 방지)."""
    if not text:
        return []
    out = []
    for groups in re.findall(r"\[([^\[\]]{1,40})\]|【([^【】]{1,40})】|\(([^()]{1,40})\)", str(text)):
        b = next((g for g in groups if g), "").strip()
        for r in _regions_in_piece(b):
            if r not in out:
                out.append(r)
    return out


def regions_from_loose_text(text):
    """제목·제공내역·설명 문장 전체에서 시·도/권역명을 찾는다.
    ('강남 의평식당', '부산 진구 피부과', '성수 팝업', '인천 부평' 같은 표기 대응)"""
    if not text:
        return []
    text = str(text)
    out = []
    if "전국" in text:
        out.append("전국")
    sidos = []
    for name, pat in SIDO_PATTERNS:
        if any(_sido_match_ok(text, m, name) for m in re.finditer(pat, text)):
            if name not in out:
                out.append(name)
            sidos.append(name)
    for sido in _cities_in(text, bracket=False, allowed_sidos=set(sidos) if sidos else None):
        if sido not in out:
            out.append(sido)
    return out


def extract_regions(*texts):
    """제목·제공내역·설명 등 여러 텍스트에서 시·도 목록을 뽑는다.
    1) [대괄호]·괄호 안 표기 우선 (여기에 시·도가 있으면 그 텍스트의 문장 스캔은 생략 — 브랜드명 오탐 방지)
    2) 괄호 안에 지역이 없을 때만 문장 전체에서 경계 있는 지역명 보완."""
    pieces = [str(t) for t in texts if t]
    out = []
    for t in pieces:
        br = regions_from_text(t)
        for r in br:
            if r not in out:
                out.append(r)
    for t in pieces:
        br = regions_from_text(t)
        if any(x in REAL_SIDO for x in br):
            continue
        for r in regions_from_loose_text(t):
            if r not in out:
                out.append(r)
    return out


def regions_from_free_text(text):
    """(호환용) 문장 안 지역명 — extract_regions와 같은 규칙."""
    return regions_from_loose_text(text)


DELIVERY_TYPES = ("배송형", "구매평", "기자단")


def regions_for_types(ctype, title, *texts):
    """유형에 맞게 지역 추출 — 방문형은 제목+설명, 배송형·구매평·기자단은 제목 위주(없으면 재택).
    (배송 상품 설명문에 적힌 공장·농장 소재지를 지역으로 오탐하지 않도록)"""
    ctype = ctype or []
    regs = extract_regions(title)
    if not regs and not any(t in ctype for t in DELIVERY_TYPES):
        regs = extract_regions(*texts)
    if not regs and any(t in ctype for t in DELIVERY_TYPES):
        regs = ["재택"]
    return regs


def channel_from_media_text(text):
    if not text:
        return []
    t = text.replace(" ", "")
    out = []
    mapping = [
        ("인스타", "인스타그램"), ("릴스", "릴스"), ("블로그", "블로그"),
        ("유튜브", "유튜브"), ("쇼츠", "유튜브"), ("틱톡", "틱톡"), ("클립", "클립"),
        ("샤오홍", "샤오홍슈"), ("샤오홍슈", "샤오홍슈"), ("小紅書", "샤오홍슈"), ("小红书", "샤오홍슈"),
        ("xiaohongshu", "샤오홍슈"), ("xhs", "샤오홍슈"),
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


# ------------------------------------------------------ category (카테고리) ----
# 제목·제공내역(+원본 사이트의 카테고리 힌트) 키워드만으로 1개 카테고리를 정한다. 외부 API·AI 호출 없음.
CATEGORY_RULES = {
    "헤어·뷰티샵": [
        "헤어", "미용실", "살롱", "펌", "염색", "탈색", "두피", "헤드스파", "왁싱", "네일", "젤네일",
        "속눈썹", "눈썹", "브로우", "반영구", "문신", "헤어라인", "가르마", "바버", "이발", "매직",
        "볼륨펌", "커트", "레이어드컷", "드라이", "클리닉", "스타일링", "hair", "salon", "perm", "dye",
        "brow", "lash", "nail", "waxing", "scalp",
    ],
    "맛집·카페": [
        "맛집", "식당", "카페", "디저트", "베이커리", "빵", "커피", "음료", "와인", "주점", "술집", "칵테일",
        "레스토랑", "외식", "음식", "메뉴", "식사", "삼겹", "육회", "초밥", "스시", "파스타", "피자", "치킨",
        "국밥", "분식", "떡볶이", "마라탕", "한식", "중식", "일식", "양식", "브런치", "케이크", "마카롱",
        "도넛", "아이스크림", "젤라또", "호떡", "과자", "정육", "횟집", "해산물", "스테이크", "버거",
        "샌드위치", "다이닝", "찻집", "호프", "이자카야", "포차", "뷔페", "밥집", "국수", "라멘", "만두",
        "고기", "족발", "보쌈", "닭한마리", "곱창", "대창", "주막", "선술집", "비스트로", "식권",
        "식사권", "금액권", "떡", "강정", "대게", "해물", "전골", "칼국수", "게장", "목살", "겹살", "등심",
        "샐러드", "채소", "식품", "반찬", "김치", "건어물", "멸치", "재래김", "cafe", "café", "coffee",
        "dessert", "restaurant", "dining", "bakery", "brunch", "bar", "pub",
    ],
    "숙박·여행": [
        "호텔", "리조트", "숙박", "펜션", "모텔", "풀빌라", "글램핑", "캠핑", "여행", "투어", "항공", "항공권",
        "패키지", "레저", "스키", "서핑", "테마파크", "놀이동산", "에버랜드", "롯데월드", "워터파크",
        "온천", "객실", "1박", "2박", "숙소", "hotel", "resort", "stay", "trip",
        "tour", "travel", "camping",
    ],
    "건강·운동": [
        "헬스", "필라테스", "요가", "피티", "운동", "다이어트", "크로스핏", "클라이밍", "보충제",
        "영양제", "유산소", "체육관", "스쿼시", "테니스", "골프", "볼링", "사우나", "찜질방", "한의원",
        "치과", "내과", "정형외과", "안과", "이비인후과", "비만", "자세교정", "도수치료", "마사지",
        "크레아틴", "몸매", "헬스장", "gym", "fitness", "pilates", "yoga", "workout", "wellness", "spa",
    ],
    "패션": [
        "패션", "의류", "옷", "니트", "후드", "맨투맨", "티셔츠", "셔츠", "원피스", "스커트", "팬츠",
        "청바지", "데님", "자켓", "코트", "패딩", "가방", "백팩", "파우치", "지갑", "신발", "스니커즈",
        "운동화", "부츠", "샌들", "액세서리", "주얼리", "반지", "목걸이", "귀걸이", "모자", "버킷햇",
        "선글라스", "안경", "시계", "스카프", "머플러", "양말", "수영복", "속옷", "란제리", "아동복",
        "대여", "룩북", "패브릭", "소품샵", "코디", "아우터", "fashion", "clothing", "apparel", "outfit", "jewelry",
    ],
    "뷰티": [
        "화장품", "코스메틱", "스킨케어", "메이크업", "립", "립스틱", "틴트", "파운데이션", "쿠션", "컨실러",
        "세럼", "앰플", "크림", "토너", "로션", "에센스", "마스크팩", "클렌징", "폼", "선크림", "자외선",
        "선스틱", "향수", "바디워시", "바디로션", "섀도우", "팔레트", "브러시", "뷰티", "피부", "피부과",
        "피부시술", "시술", "보톡스", "레이저", "필러", "레디어스", "리프팅", "태닝", "약국", "샴푸",
        "트리트먼트", "헤어오일", "헤어앰플", "미용", "컬러링", "샤워젤", "모이스처", "beauty", "cosmetic",
        "skincare", "makeup", "aesthetic", "clinic",
    ],
    "라이프·가전": [
        "가전", "전자", "충전기", "케이블", "이어폰", "헤드폰", "스피커", "청소기", "공기청정기", "제습기",
        "가습기", "정수기", "선풍기", "에어컨", "히터", "밥솥", "커피머신", "블렌더", "전기포트", "조명",
        "램프", "가구", "침대", "매트리스", "소파", "책상", "의자", "수납", "주방", "텀블러", "식기",
        "냄비", "프라이팬", "세제", "청소", "생활용품", "캔들", "방향제", "침구", "이불", "커튼", "카펫",
        "반려동물", "반려견", "강아지", "고양이", "펫", "사료", "유아", "육아", "아기", "키즈", "장난감",
        "완구", "문구", "도서", "책", "교육", "과외", "어학", "인강", "앱", "서비스", "구독", "요금제",
        "금융", "카드", "보험", "자동차", "세차", "타이어", "디지털", "액자", "필름", "마스크", "패드",
        "생활", "리빙", "홈", "app", "digital", "lifestyle", "service", "electronics",
    ],
}

# 원본 사이트가 알려 주는 카테고리 → 화면 카테고리
CAT_HINT_MAP = {
    "맛집": "맛집·카페", "카페": "맛집·카페", "카페 · 디저트": "맛집·카페", "식품": "맛집·카페",
    "미용실": "헤어·뷰티샵", "미용실 · 네일": "헤어·뷰티샵", "헤어": "헤어·뷰티샵", "네일": "헤어·뷰티샵",
    "병원": "뷰티", "병원 · 시술": "뷰티", "뷰티": "뷰티",
    "여행": "숙박·여행", "숙박": "숙박·여행", "Hotels & Stays": "숙박·여행", "Travel & Experiences": "숙박·여행",
    "Food & Dining": "맛집·카페", "K-Beauty": "뷰티", "Fashion & Shopping": "패션", "패션": "패션",
    "Health & Wellness": "건강·운동", "Lifestyle & More": "라이프·가전", "Digital Services & Apps": "라이프·가전",
    "사진관": "기타", "교육": "라이프·가전", "문화": "기타", "생활": "라이프·가전", "운동": "건강·운동",
    "소품샵": "패션",
}

HAIR_STRONG_KW = ("헤어", "미용실", "펌", "염색", "두피", "네일", "왁싱", "속눈썹", "눈썹", "문신",
                  "헤드스파", "레이어드컷", "커트", "hair", "salon")


def classify_category(title, offer="", hint=""):
    """제목·제공내역·원본 카테고리 힌트로 카테고리 1개를 결정."""
    h = (hint or "").strip()
    text = (f"{title or ''} {offer or ''}").lower()
    if h:
        for k, v in CAT_HINT_MAP.items():
            if k and (h == k or h.startswith(k)):
                if (v in ("뷰티", "헤어·뷰티샵") and not h.startswith("병원")
                        and any(kw in text for kw in HAIR_STRONG_KW)):
                    return "헤어·뷰티샵"
                return v
    best, best_score = "", 0
    for cat, kws in CATEGORY_RULES.items():
        score = 0
        for kw in kws:
            k = kw.lower()
            if k in text:
                score += 3 if len(k) >= 3 else 2
        if score > best_score:
            best, best_score = cat, score
    return best or "기타"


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
    reward = kw.get("reward")
    reward_text = kw.get("rewardText") or ""
    cat_hint = kw.get("cat_hint") or kw.get("category") or ""
    category = kw.get("category") if kw.get("category") in CATEGORY_ORDER else classify_category(title, offer, cat_hint)
    reward_kind = kw.get("rewardKind")
    if reward_kind not in REWARD_KINDS:
        reward_kind = "원고료 확정" if (reward or 0) > 0 else "제공형"
    unit = reward_unit(reward_kind, reward, reward_text)
    item = {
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
        "reward": reward,
        "rewardText": reward_text,
        "rewardUnit": unit,
        "offer": offer,
        "applicants": kw.get("applicants"),
        "recruit": kw.get("recruit"),
        "deadline": kw.get("deadline"),
        "alwaysOpen": bool(kw.get("alwaysOpen")),
        "category": category,
        "rewardKind": reward_kind,
        "lang": kw.get("lang") or "ko",
    }
    if kw.get("titleOriginal"):
        item["titleOriginal"] = str(kw["titleOriginal"]).strip()
    return item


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
                rtypes = map_reviewnote_type(o.get("sort"))
                rregs = [city] if city else regions_for_types(rtypes, o.get("title"), o.get("offer"))
                out.append(mk(
                    src, site, o.get("id"),
                    title=o.get("title"),
                    url=f"https://www.reviewnote.co.kr/campaigns/{o.get('id')}",
                    image=img,
                    channels=map_reviewnote_channel(o.get("channel")),
                    types=rtypes,
                    regions=rregs,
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
            regions = regions_for_types(ctype, subj, it.get("cp_opt_name"), it.get("cp_opt_text"), it.get("cp_description"))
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
            regions = regions_for_types(ctype, subj, it.get("cp_description"))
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
            regions = regions_for_types(ctype, subj, desc)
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
    # 1015(인스타) 카테고리가 기존 수집기에서 빠져 있었다 (2026-12-23 추가)
    cats = {832: "방문", 829: "제품", 1048: "구매평", 834: "기자단", 1015: "인스타"}
    for cid, kind in cats.items():
        seen_cat = set()
        for page in range(1, 8):
            r = http_get(f"https://www.ringble.co.kr/category/{cid}", params={"page": page},
                         sleep=0.15)
            if r is None:
                break
            doc = LH.fromstring(r.text)
            cards = doc.xpath("//a[contains(@class,'rn-k')]")
            if not cards:
                break
            new_found = 0
            for a in cards:
                href = a.get("href") or ""
                m = re.search(r"/campaign/(\d+)", href)
                if not m:
                    continue
                cid_num = m.group(1)
                if cid_num in seen_cat:
                    continue
                seen_cat.add(cid_num)
                new_found += 1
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
                reg = regions_for_types(types, title, offer)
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
            if len(cards) < 20 or new_found == 0:
                break
    log(f"  ringble total={len(out)}", verbose)
    return clean_dedup(out)


def brandazine_intro(text):
    """브랜더진 상세 페이지 텍스트에서 '캠페인 소개' 본문 추출 (장소·팝업 안내 포함)."""
    m = re.search(r"캠페인 소개\s*(.+?)\s*(?:제공 상품|지원 방법|브랜드 페이지)", text or "")
    return m.group(1)[:1000] if m else ""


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
            # 캠페인 소개 본문(장소 안내 포함) — 제목·제공내역에 없는 방문지를 보강
            intro = brandazine_intro(text)
            regions = extract_regions(it["title"], offer, intro) if ("방문형" in types or "기자단" in types) else []
            if not regions:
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
            elif "페이백" in tag_join or "구매평" in tag_join or "구매평" in title_txt:
                ctype.append("구매평")
            else:
                ctype.append("방문형")
            if not ch:
                ch = ["블로그"]
            reg = regions_for_types(ctype, title_txt, desc)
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
        types = ["방문형"] if "배송" not in desc else ["배송형"]
        regs = regions_for_types(types, title, area, desc)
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


# ------------------------------------------------------------ 2026-12-22 추가 (유료·공개 API) ----
TAGBY_CHANNEL = {
    "INSTAGRAM": "인스타그램", "INSTAGRAM_REELS": "릴스", "BLOG": "블로그",
    "YOUTUBE": "유튜브", "YOUTUBE_SHORTS": "유튜브", "YOUTUBE_COMBINE": "유튜브",
    "TIKTOK": "틱톡", "CLIP": "클립",
}


def crawl_tagby(verbose=False):
    """태그바이(tagby.io) — 공개 JSON API(로그인 없음) + 상세 API.
    - 목록: GET https://tagby.io/api/tagby/campaign/list/biz?sort=RECENT&page=N&size=50 (헤더 X-Api-Version: v2)
    - 상세: POST https://tagby.io/api/sync/campaign/info/public/ {"campaign_idx": idx}
    - is_external=true(아싸뷰·포블로그 등 외부 연동 — 원 사이트와 중복)는 제외
    - selection_at 이 없고 is_endless=true 인 캠페인은 상시모집(alwaysOpen)"""
    src, site = "tagby", "태그바이"
    api = "https://tagby.io/api/tagby/campaign/list/biz"
    hdr = {"Accept": "application/json", "X-Api-Version": "v2", "Referer": "https://tagby.io/recruit"}
    candidates = []
    idle_pages = 0
    for page in range(1, 31):
        d = http_json(api, params={"sort": "RECENT", "page": page, "size": 50}, headers=hdr, sleep=0.15)
        if not d:
            break
        lst = (d.get("data") or {}).get("result") or []
        if not lst:
            break
        added = 0
        for it in lst:
            if it.get("is_external"):
                continue
            sel = it.get("selection_at")
            deadline = iso_to_kst_date(sel) if sel else None
            if deadline and is_expired(deadline):
                continue
            candidates.append((it, deadline))
            added += 1
        idle_pages = idle_pages + 1 if added == 0 else 0
        if idle_pages >= 4:
            break
    log(f"  tagby candidates={len(candidates)}", verbose)

    detail_api = "https://tagby.io/api/sync/campaign/info/public/"
    d_hdr = {"Accept": "application/json", "X-Api-Version": "v2", "Origin": "https://tagby.io",
             "Referer": "https://tagby.io/recruit", "Content-Type": "application/json"}

    def build(entry):
        it, deadline = entry
        idx = it.get("idx")
        dd = http_post_json(detail_api, json_body={"campaign_idx": idx}, headers=d_hdr, sleep=0.04, retries=2)
        det = (dd or {}).get("data") if isinstance(dd, dict) else None
        det = det or {}
        if det:
            deadline = iso_to_kst_date(det.get("selection_at")) or deadline
            always = bool(det.get("is_endless")) and not deadline
            if deadline and is_expired(deadline):
                return None
        else:
            always = not deadline
        brand = (det.get("brand_name") or it.get("brand_name") or "").strip()
        title = re.sub(r"\s+", " ", det.get("title") or it.get("title") or "").strip()
        if brand and brand not in title:
            title = f"[{brand}] {title}"
        ch = [TAGBY_CHANNEL[c] for c in (det.get("sns_channel") or it.get("sns_channel") or []) if c in TAGBY_CHANNEL]
        ctype, regions, offers = [], [], []
        for ci in (det.get("campaign_item_list") or []):
            if ci.get("is_delivery"):
                ctype.append("배송형")
            if (ci.get("offer_item") or "").upper() == "OFFLINE":
                ctype.append("방문형")
            if ci.get("title"):
                offers.append(str(ci.get("title")).strip())
            addr = ci.get("visit_address_basic") or ""
            if addr:
                regions.extend(extract_regions(addr))
        ttype = (det.get("type") or it.get("type") or "").upper()
        if ttype == "PURCHASE_REVIEW":
            ctype.append("구매평")
        if "기자단" in (det.get("category") or "") or "기자단" in title:
            ctype.append("기자단")
        if not ctype:
            ctype = ["기타"]
        if not regions:
            regions = regions_for_types(ctype, title, det.get("detail_text") or "")
        if not regions and "방문형" in ctype:
            regions = ["전국"]
        vals = [v for v in ([to_int(det.get("reward_point")) or 0] +
                            [to_int(r.get("price")) or 0 for r in (det.get("campaign_reward_list") or [])
                             if (r.get("type") or "").upper() == "CASH"]) if v]
        reward = max(vals) if vals else (to_int(it.get("cash_reward")) or 0)
        offer = " / ".join(dict.fromkeys(offers)) or (det.get("detail_text") or "").strip()[:120]
        return mk(
            src, site, idx, title=title,
            url=f"https://tagby.io/recruit/{idx}",
            image=it.get("thumb_img_url") or det.get("thumb_img_url") or "",
            channels=ch, types=ctype, regions=regions,
            reward=reward or None, rewardText=(fmt_points(reward) if reward else ""),
            offer=offer,
            applicants=to_int(it.get("apply_count")),
            recruit=to_int(it.get("max_apply_count")),
            deadline=deadline, alwaysOpen=always,
        )

    out = []
    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = [ex.submit(build, c) for c in candidates]
        for f in as_completed(futs):
            try:
                res = f.result()
                if res:
                    out.append(res)
            except Exception:
                log("  tagby detail error: " + traceback.format_exc(limit=1), verbose)
    log(f"  tagby total={len(out)}", verbose)
    return clean_dedup(out)


WEU_CHANNEL = {"네이버 블로그": "블로그", "인스타그램": "인스타그램", "유튜브": "유튜브",
               "틱톡": "틱톡", "네이버 클립": "클립", "릴스": "릴스"}


ADDRESS_TEXT_RE = re.compile(r"주소\s*([^\s:][^복]{2,60}?)\s*복사")


def regions_from_store_detail(url, timeout=25):
    """상세 페이지의 매장 주소('주소전남 목포시 산정동 1766복사')에서 시·도 추출.
    페이지 하단 회사 주소('주소: 서울특별시 …')는 콜론이 붙고 '복사'가 없어 제외된다."""
    r = http_get(url, sleep=0.1, timeout=timeout, retries=2)
    if r is None:
        return []
    doc = LH.fromstring(r.text)
    for s in doc.xpath("//script|//style|//noscript"):
        s.getparent().remove(s)
    text = re.sub(r"\s+", " ", doc.text_content()).strip()
    for m in ADDRESS_TEXT_RE.finditer(text):
        regs = extract_regions(m.group(1))
        if regs:
            return regs
    return []


def crawl_weu(verbose=False):
    """위뷰(WE:U, weu.kr) — SSR 목록(ko-kr/campaignlist?page=N) 카드 파싱.
    페이지=N은 1~N 페이지를 누적 렌더링하므로 page=1로 전체 페이지 수를 확인한 뒤 마지막 페이지를 한 번에 받는다.
    카드 data-testid: campaign-card / card-deadline / card-area / card-name / card-offer / card-seats / card-points / svg[aria-label]"""
    src, site = "weu", "위뷰"
    base = "https://weu.kr"

    def fetch_cards(page):
        r = http_get(f"{base}/ko-kr/campaignlist", params={"page": page}, sleep=0.2, timeout=25)
        if r is None:
            return None, []
        doc = LH.fromstring(r.text)
        return doc, doc.xpath('//a[@data-testid="campaign-card"]')

    doc, first_cards = fetch_cards(1)
    if not first_cards:
        return []
    maxp = 1
    for href in doc.xpath('//a[contains(@href,"campaignlist?page=")]/@href'):
        mm = re.search(r"page=(\d+)", href)
        if mm:
            maxp = max(maxp, int(mm.group(1)))
    all_cards = first_cards
    if maxp > 1:
        _, all_cards = fetch_cards(maxp)
        if not all_cards:
            all_cards = first_cards

    def txt(a, testid):
        els = a.xpath(f'.//*[@data-testid="{testid}"]')
        return re.sub(r"\s+", " ", els[0].text_content()).strip() if els else ""

    out, seen = [], set()
    for a in all_cards:
        href = a.get("href") or ""
        m = re.search(r"/detailPage/(\d+)", href)
        if not m or m.group(1) in seen:
            continue
        cid = m.group(1)
        seen.add(cid)
        name, offer = txt(a, "card-name"), txt(a, "card-offer")
        deadline, always = parse_deadline_text(txt(a, "card-deadline"))
        if is_expired(deadline):
            continue
        area = txt(a, "card-area")
        types = ["기자단"] if "기자단" in (name + " " + offer) else ["방문형"]
        regs = extract_regions(area, name, offer)
        if not regs and "방문형" in types:
            # 카드에 지역 표기가 없으면 상세 페이지의 매장 주소에서 보완
            regs = regions_from_store_detail(f"{base}/ko-kr/detailPage/{cid}")
        district = ""
        if "·" in area:
            parts = [p.strip() for p in area.split("·") if p.strip()]
            if len(parts) >= 2 and parts[1] not in ("기타",):
                district = parts[1]
        channels = []
        for lbl in a.xpath(".//svg/@aria-label"):
            ch = WEU_CHANNEL.get(lbl.strip())
            if ch and ch not in channels:
                channels.append(ch)
        pts = txt(a, "card-points")
        reward = to_int(pts) if pts else None
        seats = txt(a, "card-seats")
        applicants = recruit = None
        mm = re.search(r"신청\s*([\d,]+)", seats)
        if mm:
            applicants = to_int(mm.group(1))
        mm = re.search(r"정원\s*([\d,]+)", seats)
        if mm:
            recruit = to_int(mm.group(1))
        if not regs and "배송형" in types:
            regs = ["재택"]
        img = a.xpath(".//img/@src")
        out.append(mk(
            src, site, cid, title=name,
            url=f"{base}/ko-kr/detailPage/{cid}",
            image=(img[0] if img else ""),
            channels=channels, types=types, regions=regs, district=district,
            reward=reward, rewardText=(fmt_points(reward) if reward else ""),
            offer=offer, applicants=applicants, recruit=recruit,
            deadline=deadline, alwaysOpen=always,
        ))
    log(f"  weu total={len(out)} (maxpage={maxp})", verbose)
    return clean_dedup(out)


def crawl_reviewus(verbose=False):
    """리뷰어스(reviewus.co.kr) — 공개 JSON 목록(review_campaign_list.php?json=list&page=N).
    scroll AJAX와 같은 공개 엔드포인트. cp_media_* 플래그·cp_point_cut·cp_order_cut/cp_recruit_cut·cp_day(D-Day N) 제공."""
    src, site = "reviewus", "리뷰어스"
    endpoint = "https://reviewus.co.kr/review_campaign_list.php"
    hdr = {"Accept": "application/json", "X-Requested-With": "XMLHttpRequest",
           "Referer": "https://reviewus.co.kr/review_campaign_list.php"}
    out = []
    for page in range(1, 21):
        d = http_json(endpoint, params={"json": "list", "page": page}, headers=hdr, sleep=0.15)
        if not d:
            break
        lst = d.get("list") or []
        if not lst:
            break
        for it in lst:
            cid = it.get("cp_id")
            subj = (it.get("cp_subject") or "").strip()
            desc = re.sub(r"\s+", " ", str(it.get("cp_description") or "")).strip()
            ctype = map_generic_type(it.get("cp_type_cut"))
            deadline, always = parse_deadline_text(it.get("cp_day") or "")
            if is_expired(deadline):
                continue
            ch = []
            for flag, name in (("cp_media_blog", "블로그"), ("cp_media_instagram", "인스타그램"),
                               ("cp_media_instagram_reels", "릴스"), ("cp_media_youtube", "유튜브"),
                               ("cp_media_youtube_shorts", "유튜브"), ("cp_media_tiktok", "틱톡")):
                if str(it.get(flag)) == "1" and name not in ch:
                    ch.append(name)
            regions = regions_for_types(ctype, subj, desc, it.get("cp_addr1"))
            pt = to_int(it.get("cp_point_cut")) or 0
            out.append(mk(
                src, site, cid, title=subj,
                url=f"https://reviewus.co.kr/review_campaign.php?cp_id={cid}",
                image=urljoin("https://reviewus.co.kr/", (it.get("cp_img_cut") or "").lstrip("./")),
                channels=ch, types=ctype, regions=regions,
                reward=pt or None, rewardText=(fmt_points(pt) if pt else ""),
                offer=desc,
                applicants=to_int(it.get("cp_order_cut")), recruit=to_int(it.get("cp_recruit_cut")),
                deadline=deadline, alwaysOpen=always,
            ))
        if len(lst) < 12:
            break
    log(f"  reviewus total={len(out)}", verbose)
    return clean_dedup(out)


WEREVIEW_CHANNEL = {"REELS": "릴스", "SHORTS": "유튜브", "TIKTOK": "틱톡", "CLIP": "클립",
                    "BLOG": "블로그", "INSTAGRAM": "인스타그램", "YOUTUBE": "유튜브"}


def crawl_wereview(verbose=False):
    """위리뷰(wereview.fun) — 공개 캠페인 검색 API(POST /api/campaign/search).
    body {"campaignStatus":"APPLY"} + page/size=100 으로 모집 중 캠페인만 조회. 원고료(rewardAmount)·제품가(itemValue) 포함."""
    src, site = "wereview", "위리뷰"
    api = "https://www.wereview.fun/api/campaign/search"
    hdr = {"Accept": "application/json", "Content-Type": "application/json",
           "Origin": "https://www.wereview.fun", "Referer": "https://www.wereview.fun/campaign-list"}
    out = []
    for page in range(1, 11):
        url = f"{api}?sort=pinned,desc&sort=campaignStatusSequence,asc&page={page}&size=100"
        d = http_post_json(url, json_body={"campaignStatus": "APPLY"}, headers=hdr, sleep=0.2, timeout=25)
        if not d or not d.get("success"):
            break
        data = d.get("data") or {}
        lst = data.get("content") or []
        if not lst:
            break
        for it in lst:
            cid = it.get("id")
            tl = it.get("campaignCycleTimeline") or {}
            m = re.search(r"(20\d{2})-(\d{2})-(\d{2})", str(tl.get("campaignApplyEndDate") or ""))
            deadline = f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else None
            if is_expired(deadline):
                continue
            brand = (it.get("brandName") or "").strip()
            name = (it.get("productName") or "").strip() or (it.get("storeName") or "").strip()
            title = f"[{brand}] {name}" if brand and brand not in name else name
            ctype = []
            ct = (it.get("campaignType") or "").upper()
            et = (it.get("experienceType") or "").lower()
            if "purchase" in et or "payback" in et:
                ctype.append("구매평")
            if ct == "STORE" or "store" in et:
                ctype.append("방문형")
            if "delivery" in et or (ct == "PRODUCT" and not ctype):
                ctype.append("배송형")
            if not ctype:
                ctype.append("기타")
            ch = [WEREVIEW_CHANNEL[x] for x in [str(it.get("mediaType") or "").upper()] if x in WEREVIEW_CHANNEL]
            regions, district = [], ""
            addr = it.get("storeAddress") or {}
            if isinstance(addr, dict):
                for key in ("addressDepth1", "addressDepth2", "roadAddress", "jibunAddress"):
                    if addr.get(key):
                        regions.extend(extract_regions(addr.get(key)))
                district = str(addr.get("addressDepth2") or "").strip()
            if not regions:
                regions = regions_for_types(ctype, title)
            reward = to_int(it.get("rewardAmount")) or 0
            out.append(mk(
                src, site, cid, title=title,
                url=f"https://www.wereview.fun/campaign/{cid}",
                image=it.get("thumbnailImage") or "",
                channels=ch, types=ctype, regions=regions, district=district,
                reward=reward or None, rewardText=(f"{reward:,}원" if reward else ""),
                offer=(it.get("serveText") or "").strip(),
                applicants=to_int(it.get("displayApplyCount")), recruit=to_int(it.get("maxApplyCount")),
                deadline=deadline,
            ))
        total_pages = to_int(data.get("totalPages")) or 1
        if page >= total_pages:
            break
    log(f"  wereview total={len(out)}", verbose)
    return clean_dedup(out)


REVU_MEDIA = {"blog": "블로그", "instagram": "인스타그램", "youtube": "유튜브", "clip": "클립",
              "tiktok": "틱톡"}


def crawl_revu(verbose=False):
    """레뷰(revu.net) — 공개 목록 API(api.weble.net/v1/campaigns/{deadline,high-selection,premier,trending,upcoming}).
    전체 목록(/v1/campaigns)은 401 로그인 필요하지만, 홈·기획전 공개 엔드포인트 5종은 로그인 없이 조회 가능.
    모집 중(status=REQUEST, 신청기간 내)만 추림. 레뷰 포인트·원고료·프리미어 캠페인 포함."""
    src, site = "revu", "레뷰"
    hdr = {"Accept": "application/json", "Origin": "https://www.revu.net", "Referer": "https://www.revu.net/"}
    items = {}
    for seg in ("deadline", "high-selection", "premier", "trending", "upcoming"):
        d = http_json(f"https://api.weble.net/v1/campaigns/{seg}", params={"limit": 100, "page": 1},
                      headers=hdr, sleep=0.15, timeout=25)
        for it in (d or {}).get("items") or []:
            if it.get("id") is not None:
                items.setdefault(it["id"], it)
    today = TODAY.isoformat()
    out = []
    for it in items.values():
        if (it.get("status") or "").upper() != "REQUEST":
            continue
        started = str(it.get("requestStartedOn") or "0000-00-00")[:10]
        ended = str(it.get("requestEndedOn") or "9999-99-99")[:10]
        if not (started <= today <= ended):
            continue
        if is_expired(ended):
            continue
        cid = it.get("id")
        cats = [str(c) for c in (it.get("category") or [])]
        ctype = []
        if any("방문" in c for c in cats):
            ctype.append("방문형")
        if "배송형" in cats:
            ctype.append("배송형")
        if any("기자단" in c for c in cats):
            ctype.append("기자단")
        if any("구매" in c or "페이백" in c for c in cats):
            ctype.append("구매평")
        if not ctype:
            ctype = ["기타"]
        ch = [REVU_MEDIA.get(str(it.get("media") or "").lower(), "")]
        ch = [c for c in ch if c]
        venue = it.get("venue") or {}
        regions = extract_regions(venue.get("addressFirst")) or regions_for_types(ctype, it.get("item"), it.get("localTag"))
        cd = it.get("campaignData") or {}
        pt = to_int(cd.get("point")) or 0
        reward_txt = str(cd.get("reward") or "").strip()
        offer = "" if reward_txt.replace(" ", "") in ("레뷰포인트", "") else reward_txt
        st = it.get("campaignStats") or {}
        title = str(it.get("item") or "").strip()
        if (it.get("type") or "") in ("premier", "naver_influencer") and "프리미어" not in title:
            title = f"[프리미어] {title}"
        out.append(mk(
            src, site, cid, title=title,
            url=f"https://www.revu.net/campaign/{cid}",
            image=it.get("thumbnail") or "",
            channels=ch, types=ctype, regions=regions,
            reward=pt or None, rewardText=(fmt_points(pt) if pt else ""),
            offer=offer, applicants=to_int(st.get("requestCount")), recruit=to_int(it.get("reviewerLimit")),
            deadline=ended,
        ))
    log(f"  revu total={len(out)} (public segments union={len(items)})", verbose)
    return clean_dedup(out)


# ------------------------------------------------------------ 2026-12-22 샤오홍슈·글로벌 ----
# 순수 Python 규칙(non-AI)으로 영문 캠페인의 제목·보상·자격을 한국어 요약 라벨로 바꾼다.
CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff]")


def ko_only(text):
    """ONDA 같은 한/중 병기 문구에서 중국어 조각을 덜어낸다. (예: '표현 / 中文' → '표현')"""
    if not text:
        return ""
    t = str(text)
    parts = re.split(r"\s+/\s+|\n+", t)
    kept = [p.strip() for p in parts if p.strip() and not CJK_RE.search(p)]
    if kept:
        t = " / ".join(kept)
    t = re.sub(r"\s*\([^)]*[\u3400-\u9fff][^)]*\)", "", t)
    t = re.sub(r"\s*\[[^\]]*[\u3400-\u9fff][^\]]*\]", "", t)
    return re.sub(r"\s+", " ", t).strip()


def md_to_date(month, day):
    """'12/28' 같은 월/일을 연도 포함 YYYY-MM-DD로 (연말·연초 경계 고려)."""
    try:
        m, d = int(month), int(day)
        y = TODAY.year
        cand = datetime(y, m, d).date()
        if (TODAY - cand).days > 30:
            cand = datetime(y + 1, m, d).date()
        return cand.isoformat()
    except Exception:
        return None


def krw_ko(n):
    """50000 → '5만 원', 99000 → '9만 9,000원', 55000 → '5만 5,000원'."""
    n = int(n)
    if n >= 10000:
        man, rest = divmod(n, 10000)
        return f"{man}만 원" if rest == 0 else f"{man}만 {rest:,}원"
    return f"{n:,}원"


# ---- 온다코리아 ONDA (https://ondakr.com/c/visit) — SSR 카드 + 상세(/c/campaign/{id}) ----
def crawl_ondakr(verbose=False):
    """온다코리아: 방문 캠페인 중 pmark 가 '샤오홍슈' 인 카드만 수집.
    robots: /c/visit · /c/campaign/ Allow (/api/ Disallow → API 호출 없음)."""
    src, site = "ondakr", "온다코리아"
    r = http_get("https://ondakr.com/c/visit", sleep=0.2, timeout=25)
    if r is None:
        return []
    doc = LH.fromstring(r.text)
    targets = []
    for art in doc.xpath('//article[contains(@class,"cmp")]'):
        marks = {i.get("title") for i in art.xpath('.//i[contains(@class,"pmark")]')}
        if "샤오홍슈" not in marks:
            continue
        href = (art.xpath('.//a[contains(@class,"cmp-go")]/@href') or [""])[0]
        m = re.search(r"/c/campaign/([^/?#]+)", href)
        cid = m.group(1) if m else (art.get("id") or "").replace("cmp-", "")
        if not cid:
            continue
        img = (art.xpath(".//img/@src") or [""])[0]
        targets.append((cid, img))

    def build(entry):
        cid, img = entry
        url = f"https://ondakr.com/c/campaign/{cid}"
        rr = http_get(url, sleep=0.08, timeout=25, retries=2)
        if rr is None:
            return None
        d = LH.fromstring(rr.text)
        h1 = d.xpath("//h1/text()")
        title = ko_only(h1[0].strip() if h1 else "")
        brand_raw = "".join(d.xpath('//p[contains(@class,"cdt-brand")]/text()')).strip()
        if " / " in brand_raw:
            brand_raw = brand_raw.split(" / ")[-1].strip()
        brand = ko_only(brand_raw)
        sched = {}
        for div in d.xpath('//dl[contains(@class,"cdt-sched")]//div'):
            dt = "".join(div.xpath("./dt//text()")).strip()
            dd = re.sub(r"\s+", " ", div.xpath("./dd//text()") and div.xpath("./dd")[0].text_content() or "").strip()
            if dt:
                sched[dt] = dd
        cond = {}
        for li in d.xpath('//ul[contains(@class,"cdt-cond")]//li'):
            b = "".join(li.xpath("./b//text()")).strip()
            sp = re.sub(r"\s+", " ", li.xpath("./span")[0].text_content() if li.xpath("./span") else "").strip()
            if b:
                cond[b] = sp
        rows = {}
        for dt, dd in zip(d.xpath('//dl[contains(@class,"cdt-rows")]//dt'), d.xpath('//dl[contains(@class,"cdt-rows")]//dd')):
            rows[re.sub(r"\s+", " ", dt.text_content()).strip()] = re.sub(r"\s+", " ", dd.text_content()).strip()
        offer = ko_only(rows.get("제공 내용", ""))[:140]
        dl_txt = sched.get("신청 마감", "")
        always = "상시" in dl_txt
        dm = re.search(r"(20\d{2})-(\d{1,2})-(\d{1,2})", dl_txt)
        deadline = f"{dm.group(1)}-{int(dm.group(2)):02d}-{int(dm.group(3)):02d}" if dm else None
        if not always and not deadline and "상시" not in dl_txt:
            always = True
        prog = " " .join(re.sub(r"\s+", " ", x.text_content()) for x in d.xpath('//p[contains(@class,"cdt-prog-n")]'))
        mm = re.search(r"신청\s*([\d,]+)", prog)
        applicants = int(mm.group(1).replace(",", "")) if mm else None
        mm = re.search(r"모집\s*([\d,]+)\s*명", prog)
        recruit = int(mm.group(1).replace(",", "")) if mm else None
        region_ko = ko_only(cond.get("방문 지역", ""))
        toks = [t for t in region_ko.split() if t]
        regs = extract_regions(region_ko) if region_ko else []
        district = toks[1] if len(toks) > 1 else ""
        cat_hint = cond.get("카테고리", "")
        full_title = f"[{brand}] {title}".strip() if brand and brand not in title else title
        return mk(
            src, site, cid, title=full_title, url=url,
            image=img if img.startswith("http") else (("https://ondakr.com" + img) if img.startswith("/") else ""),
            channels=["샤오홍슈"], types=["방문형"], regions=regs, district=district,
            reward=None, rewardText="", offer=offer,
            applicants=applicants, recruit=recruit,
            deadline=deadline, alwaysOpen=always,
            rewardKind="제공형", cat_hint=cat_hint, lang="ko",
        )

    out = []
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(build, t) for t in targets]
        for f in as_completed(futs):
            try:
                res = f.result()
                if res:
                    out.append(res)
            except Exception:
                log("  ondakr detail error: " + traceback.format_exc(limit=1), verbose)
    log(f"  ondakr xhs={len(out)} (cards={len(targets)})", verbose)
    return clean_dedup(out)


# ---- 피클리 Pickly (https://picklykorea.kr/) — 홈 HTML 카드(샤오홍슈 = 홈 − /naverblog) ----
PICKLY_CATS = ["뷰티", "맛집", "여행", "식품", "소품샵", "카페", "헤어", "네일", "운동", "숙박", "교육", "문화", "생활"]
PICKLY_LOCAL_SIDO = {
    "심곡동": "경기", "중동": "경기", "신중동": "경기", "창곡": "경기", "다산": "경기", "위례": "경기",
    "성수동1가": "서울", "성수동2가": "서울", "명동2가": "서울", "태평로2가": "서울", "종로5가": "서울",
    "충무로2가": "서울", "북창동": "서울", "신공덕": "서울", "동교": "서울", "서교": "서울",
}


def _parse_pickly_card(text):
    t = re.sub(r"\s+", " ", str(text or "")).strip()
    status = ""
    m = re.match(r"^(즉시 확정|추후 선정|페이백|모집 중)\s+", t)
    if m:
        status = m.group(1)
        t = t[m.end():]
    if t.startswith("페이백 "):
        status = status or "페이백"
        t = t[len("페이백 "):]
    followers = ""
    fm = re.search(r"팔로워\s*([\d,]+)\+\s*$", t)
    if fm:
        followers = fm.group(1)
        t = t[:fm.start()].strip()
    dl = None
    dm = re.search(r"(?:모집\s*)?마감\s*(\d{1,2})/(\d{1,2})", t)
    if dm:
        dl = md_to_date(dm.group(1), dm.group(2))
    always = bool(not dl and ("방문 가능" in t or status == "즉시 확정"))
    # 카테고리 토큰 위치
    cat, cat_idx, cat_len = "", -1, 0
    for c in PICKLY_CATS:
        mm = re.search(r"(?:^|\s)" + re.escape(c) + r"(?=\s|$)", t)
        if mm:
            i = mm.start() + (1 if t[mm.start()] == " " else 0)
            if cat_idx < 0 or i < cat_idx:
                cat, cat_idx, cat_len = c, i, len(c)
    if cat_idx >= 0:
        region_text = t[:cat_idx].strip()
        rest = t[cat_idx + cat_len:].strip()
    else:
        region_text, rest = "", t
    rest = re.sub(r"(?:모집\s*)?마감\s*\d{1,2}/\d{1,2}.*$", "", rest).strip()
    reward = None
    unit = ""
    rm = re.search(r"최대\s*([\d,]+)\s*(원|P)", rest)
    if rm:
        name = rest[:rm.start()].strip()
        reward = int(rm.group(1).replace(",", ""))
        unit = rm.group(2)
        after = rest[rm.end():].strip()
    else:
        m3 = re.search(r"(내일 방문 가능|오늘/내일 방문 가능|모집\s*마감.*)$", rest)
        name = rest[:m3.start()].strip() if m3 else rest
        after = ""
    name = re.sub(r"\s*본인 구매.*$", "", name).strip()
    after = re.sub(r"(내일 방문 가능|오늘/내일 방문 가능)\s*$", "", after).strip()
    after = re.sub(r"(\.\.\.|\.\.)$", "", after).strip()
    after = re.sub(r"[\s(\/]+$", "", after).strip()
    after = re.sub(r"\s*모집$", "", after).strip()
    return {
        "status": status, "cat": cat, "region_text": region_text, "name": name,
        "reward": reward, "unit": unit, "offer": after, "followers": followers,
        "deadline": dl, "alwaysOpen": always,
    }


def crawl_pickly(verbose=False):
    """피클리: 홈 HTML 링크 집합 − /naverblog 링크 집합 = 샤오홍슈 캠페인.
    robots: /api/ Disallow(일반 UA) → API 호출 없이 HTML만 사용."""
    src, site = "pickly", "피클리"
    r = http_get("https://picklykorea.kr/", sleep=0.2, timeout=25)
    if r is None:
        return []
    rn = http_get("https://picklykorea.kr/naverblog", sleep=0.2, timeout=25)
    naver = set(re.findall(r'href="(/business/[0-9a-f-]{36})"', rn.text)) if rn is not None else set()
    doc = LH.fromstring(r.text)
    out, seen = [], set()
    for a in doc.xpath('//a[starts-with(@href,"/business/")]'):
        href = a.get("href") or ""
        if href in seen or href in naver:
            continue
        seen.add(href)
        uid = href.rsplit("/", 1)[-1]
        parsed = _parse_pickly_card(a.text_content())
        if not parsed["name"]:
            continue
        rtoks = parsed["region_text"].replace("/", " ").split()
        regs = extract_regions(parsed["region_text"]) or []
        if not regs and rtoks:
            for tok in rtoks:
                if tok in PICKLY_LOCAL_SIDO:
                    regs = [PICKLY_LOCAL_SIDO[tok]]
                    break
        district = rtoks[-1] if rtoks else ""
        reward = parsed["reward"]
        reward_text = ""
        if reward:
            reward_text = f"최대 {reward:,}{parsed['unit']}"
        offer = parsed["offer"]
        if parsed["status"]:
            offer = (offer + " · " if offer else "") + parsed["status"]
        out.append(mk(
            src, site, uid, title=parsed["name"], url="https://picklykorea.kr" + href,
            image="", channels=["샤오홍슈"], types=["방문형"], regions=regs, district=district,
            reward=reward, rewardText=reward_text, offer=offer,
            applicants=None, recruit=None,
            deadline=parsed["deadline"], alwaysOpen=parsed["alwaysOpen"],
            rewardKind="제공형", cat_hint=parsed["cat"], lang="ko",
        ))
    log(f"  pickly xhs={len(out)}", verbose)
    return clean_dedup(out)


# ---- Infly Korea (https://global.inflykorea.com/campaigns) — 영문 SSR + 규칙 기반 한국어 라벨 ----
INFLY_CAT_EN = ["Hotels & Stays", "Food & Dining", "K-Beauty", "Fashion & Shopping",
                "Health & Wellness", "Travel & Experiences", "Lifestyle & More"]
INFLY_CAT_KO = {
    "Hotels & Stays": "숙박·여행", "Food & Dining": "맛집·카페", "K-Beauty": "뷰티",
    "Fashion & Shopping": "패션", "Health & Wellness": "건강·운동",
    "Travel & Experiences": "숙박·여행", "Lifestyle & More": "라이프·가전",
}
INFLY_BRAND_KO = {
    "LUNA HOTEL": "루나 호텔",
    "Kensington Resort Jeju Seogwipo": "켄싱턴 리조트 제주 서귀포",
    "Kensington Resort Jeju Jungmun": "켄싱턴 리조트 제주 중문",
    "Chajeonja | Kyoto Matcha Specialty Café": "차전자 교토 말차 카페",
    "LANTANA Gyeongpo": "란타나 경포 호텔",
    "Songpo Seafood Restaurant, a 40-Year Tradition": "송포횟집 (40년 전통)",
}
INFLY_PROVIDED_EXACT = {
    "1-Night Stay for Two": "2인 1박 숙박",
    "1~2 Night Stay + Breakfast for Two": "2인 1~2박 숙박 + 조식",
    "1-2 Night stay with breakfast for two": "2인 1~2박 숙박 + 조식",
    "Desserts & Drinks Worth KRW 50,000": "디저트·음료 5만 원 상당",
}
INFLY_PROVIDED_REPL = [
    ("Lake View Double Room", "호수 전망 더블룸"),
    ("Lake View Two-Room", "호수 전망 투룸"),
    ("Double Room", "더블룸"),
    ("1 night for 2 guests", "2인 1박"),
    ("for 2 people", "2인"),
    ("for Two", "2인"),
    ("Breakfast", "조식"),
    ("breakfast", "조식"),
    ("Night Stay", "박 숙박"),
    ("Night stay", "박 숙박"),
    ("Songpo Set Meal", "송포 세트 메뉴"),
    ("Set Meal", "세트 메뉴"),
    (" or ", " 또는 "),
]
INFLY_CHANNEL_KO = {
    "Instagram": "IG", "YouTube": "유튜브", "TikTok": "틱톡", "Tiktok": "틱톡",
    "Xiaohongshu": "샤오홍슈", "Threads": "스레드", "Blog": "블로그",
}
INFLY_REGION = {
    "Gangneung": ("강원", "강릉"), "Seogwipo": ("제주", "서귀포"), "Jungmun": ("제주", "중문"),
    "Sokcho": ("강원", "속초"), "Gangwon": ("강원", ""), "Jeju": ("제주", ""),
    "Seoul": ("서울", ""), "Busan": ("부산", ""), "Incheon": ("인천", ""),
    "Gyeongju": ("경북", "경주"), "Pyeongchang": ("강원", "평창"), "Yangyang": ("강원", "양양"),
    "Gyeonggi": ("경기", ""), "Daegu": ("대구", ""), "Daejeon": ("대전", ""), "Gwangju": ("광주", ""),
}


def _strip_tags_text(raw):
    raw = re.sub(r"<script.*?</script>|<style.*?</style>|<svg.*?</svg>|<template.*?</template>", " ", raw, flags=re.S | re.I)
    txt = re.sub(r"<[^>]+>", " ", raw)
    txt = HTML.unescape(txt)
    return re.sub(r"\s+", " ", txt).strip()


def _infly_provided_ko(en):
    s = re.sub(r"\s+", " ", str(en or "")).strip()
    if not s:
        return ""
    if s in INFLY_PROVIDED_EXACT:
        return INFLY_PROVIDED_EXACT[s]
    t = s.split(":")[0].strip() if ":" in s else s
    t = re.sub(r"[Ww]orth KRW\s*([\d,]+)", lambda m: krw_ko(int(m.group(1).replace(",", ""))) + " 상당", t)
    t = re.sub(r"KRW\s*([\d,]+)", lambda m: krw_ko(int(m.group(1).replace(",", ""))), t)
    for a, b in INFLY_PROVIDED_REPL:
        t = t.replace(a, b)
    t = t.replace("  ", " ").strip(" ,")
    t = re.sub(r"\(\s*", "(", t)
    t = re.sub(r"\s+\)", ")", t)
    if t.endswith("(") or t.endswith(","):
        t = t.rstrip("(, ")
    return t


def _infly_eligibility_ko(elig_en):
    txt = str(elig_en or "")
    pats = re.findall(r"(Instagram|YouTube|TikTok|Tiktok|Xiaohongshu \(RED\)|Xiaohongshu|Threads|Blog)(?::)?\s*(\d[\d,]*)\+", txt)
    seen, parts = set(), []
    for ch, n in pats:
        name = INFLY_CHANNEL_KO.get(ch) or INFLY_CHANNEL_KO.get(ch.split(" ")[0], ch)
        key = (name, n)
        if key in seen:
            continue
        seen.add(key)
        parts.append(f"{name} {n}+")
    if not parts:
        return ""
    one = ("at least one" in txt.lower()) or not txt.strip().startswith("-")
    tail = " 중 1개" if one else ""
    return "자격: " + " · ".join(parts) + tail


def crawl_infly(verbose=False):
    """Infly Korea: 공개 캠페인 목록(SSR) + 상세(SSR). 영문 → 한국어 규칙 라벨."""
    src, site = "infly", "Infly Korea"
    r = http_get("https://global.inflykorea.com/campaigns", sleep=0.2, timeout=25)
    if r is None:
        return []
    list_doc = LH.fromstring(r.text)
    card_text, card_hrefs = {}, []
    for art in list_doc.xpath("//article"):
        hrefs = [h for h in art.xpath(".//a/@href") if str(h).startswith("/campaigns/")]
        if not hrefs:
            continue
        href = hrefs[0]
        if href not in card_text:
            card_text[href] = re.sub(r"\s+", " ", art.text_content()).strip()
            card_hrefs.append(href)

    def build(href):
        url = "https://global.inflykorea.com" + href
        rr = http_get(url, sleep=0.12, timeout=25, retries=2)
        if rr is None:
            return None
        text = _strip_tags_text(rr.text)
        if "Applications closed" in text:
            return None
        hm = re.search(r"<h1[^>]*>(.*?)</h1>", rr.text, re.S)
        brand_en = HTML.unescape(re.sub(r"<[^>]+>", "", hm.group(1))).strip() if hm else ""
        # 머리 정보: 'All campaigns {location} {category} [Paid content] ...'
        head = ""
        if "All campaigns " in text:
            head = text.split("All campaigns ", 1)[1]
            for stop in (" Product/service provided", " Paid content", " Collaboration matching"):
                if stop in head:
                    head = head.split(stop, 1)[0]
                    break
        cat_en = next((c for c in INFLY_CAT_EN if c in head), "")
        loc_en = head.replace(cat_en, "").strip() if cat_en else head.strip()
        provided_en = ""
        pm = re.search(r"What's provided (.+?)(?: Content mission| Content fees| Eligibility)", text)
        if pm:
            provided_en = pm.group(1).strip()
        elig_en = ""
        em = re.search(r"Eligibility (.+?)(?: Limited Content Usage Rights| About collaboration matching)", text)
        if em:
            elig_en = em.group(1).strip()
        negotiable = "Content fees Negotiable" in text or "Content fees" in text
        prov_ko = _infly_provided_ko(provided_en)
        brand_ko = INFLY_BRAND_KO.get(brand_en, brand_en)
        elig_ko = _infly_eligibility_ko(elig_en)
        title = f"{brand_ko} · {prov_ko}".strip(" ·") if prov_ko else brand_ko
        # 채널: 목록 카드 텍스트에서 확인
        ct = card_text.get(href, "")
        chans = []
        if "Xiaohongshu" in ct or "Xiaohongshu" in text:
            chans.append("샤오홍슈")
        if "Instagram Reels" in ct or "Instagram Reel" in text:
            chans.append("릴스")
        if "Instagram Feed" in ct:
            chans.append("인스타그램")
        if "TikTok" in ct:
            chans.append("틱톡")
        if "YouTube" in ct:
            chans.append("유튜브")
        if "Blog" in ct:
            chans.append("블로그")
        dl_txt = ""
        dm = re.search(r"Application deadline (.+?) Schedule", text)
        if dm:
            dl_txt = dm.group(1).strip()
        always = "Always open" in dl_txt or not dl_txt
        deadline = None
        if not always:
            try:
                deadline = datetime.strptime(re.sub(r",?\s*\d{1,2}:\d{2}\s*[AP]M", "", dl_txt).strip(), "%b %d, %Y").date().isoformat()
            except Exception:
                dm2 = re.search(r"([A-Z][a-z]{2}) (\d{1,2}), (20\d{2})", dl_txt)
                if dm2:
                    try:
                        deadline = datetime.strptime(f"{dm2.group(1)} {dm2.group(2)} {dm2.group(3)}", "%b %d %Y").date().isoformat()
                    except Exception:
                        deadline = None
        regs, district = [], ""
        loc_tokens = re.findall(r"[A-Z][a-zA-Z]+", loc_en)
        for tok in loc_tokens:
            if tok in INFLY_REGION:
                sido, dist = INFLY_REGION[tok]
                if sido and sido not in regs:
                    regs.append(sido)
                if dist and not district:
                    district = dist
        offer = elig_ko
        if negotiable:
            offer = (offer + " · " if offer else "") + "유료 콘텐츠 · 원고료 협의"
        types = ["방문형"] if cat_en in ("Hotels & Stays", "Food & Dining") else ["기타"]
        return mk(
            src, site, href.rstrip("/").split("/")[-1], title=title, url=url,
            image="", channels=chans, types=types, regions=regs, district=district,
            reward=None, rewardText="", offer=offer,
            applicants=None, recruit=None, deadline=deadline, alwaysOpen=always,
            rewardKind=("원고료 제안 가능" if negotiable else "제공형"),
            cat_hint=cat_en, lang="en", titleOriginal=f"{brand_en} — {provided_en}".strip(" —"),
        )

    out = []
    for href in card_hrefs:
        try:
            res = build(href)
            if res:
                out.append(res)
        except Exception:
            log("  infly detail error: " + traceback.format_exc(limit=1), verbose)
    log(f"  infly total={len(out)} (cards={len(card_hrefs)})", verbose)
    return clean_dedup(out)


# ---- Soo House (https://landing.soohouse.app/discovers) — 샤오홍슈 언급 캠페인만 ----
SOO_BRAND_KO = {
    "Outsound Escape": "아웃사운드 이스케이프",
}
SOO_TERM_KO = [
    ("Korean Voice Visual Novel UGC Campaign", "한국어 보이스 비주얼노벨 UGC 캠페인"),
    ("UGC Campaign", "UGC 캠페인"),
    ("Total Benefits", "총 혜택"),
    ("App·Service Type", "앱·서비스"),
]


def crawl_soohouse(verbose=False):
    """Soo House: 공개 랜딩의 캠페인 중 Xiaohongshu(샤오홍슈)가 허용된 캠페인만 수집."""
    src, site = "soohouse", "Soo House"
    r = http_get("https://landing.soohouse.app/discovers", sleep=0.2, timeout=25)
    if r is None:
        return []
    ids = []
    for href in re.findall(r'href="(/campaigns/[0-9a-z]+)"', r.text):
        cid = href.rsplit("/", 1)[-1]
        if cid not in ids:
            ids.append(cid)
    out = []
    for cid in ids:
        url = f"https://landing.soohouse.app/campaigns/{cid}"
        rr = http_get(url, sleep=0.15, timeout=25, retries=2)
        if rr is None:
            continue
        doc = LH.fromstring(rr.text)
        for sc in doc.xpath("//script|//style|//noscript"):
            sc.getparent().remove(sc)
        text = re.sub(r"\s+", " ", doc.text_content()).strip()
        if "Xiaohongshu" not in text and "小红书" not in text:
            continue
        tm = re.search(r"<title>(.*?)</title>", rr.text, re.S)
        raw_title = HTML.unescape(tm.group(1)).split(" | ")[0].strip() if tm else ""
        host_m = re.search(r"([^ ]+(?: [^ ]+)?)Campaign host\s*(\d+)\s*applied\s*([^·]*?)\s*(?:Campaign timeline|Rewards)", text)
        host = ""
        applicants = None
        if host_m:
            host = host_m.group(1).strip()
            applicants = int(host_m.group(2))
        else:
            hm = re.search(r"Campaign host\s*(\d+)\s*applied", text)
            if hm:
                applicants = int(hm.group(1))
        # 공모 주제(브랜드): '1. Campaign SummaryBrand: X' / 'Brand\nX' → 원문 제목에서 앞부분 추출
        brand_en = ""
        bm = re.search(r"Brand:?\s*([A-Z][A-Za-z ]{2,30}?)(?:\d|Campaign|\btype\b|\s{2})", text)
        if bm:
            brand_en = bm.group(1).strip()
        if not brand_en:
            brand_en = raw_title.split(" Korean")[0].split(" UGC")[0].strip()
        brand_en = brand_en.replace("Our ", "").strip()
        brand_ko = SOO_BRAND_KO.get(brand_en, brand_en)
        title_ko = raw_title
        for en, ko in SOO_TERM_KO:
            title_ko = title_ko.replace(en, ko)
        title_ko = title_ko.split(" | ")[0].strip()
        if brand_en and brand_en in title_ko:
            title_ko = title_ko.replace(brand_en, brand_ko)
        if title_ko.startswith(brand_ko) and len(title_ko) > len(brand_ko) + 1:
            rest_t = title_ko[len(brand_ko):].strip()
            if rest_t and not rest_t.startswith(("—", "-", "·")):
                title_ko = f"{brand_ko} — {rest_t}"
        title_ko = re.sub(r"\s+", " ", title_ko).strip()
        # 보상
        rw = re.search(r"Rewards\s*₩([\d,]+)", text)
        reward = int(rw.group(1).replace(",", "")) if rw else None
        free_txt = "Free pre-release access" in text or "Provided Service" in text
        # 마감일
        dm = re.search(r"(?:Application deadline|Closes)\s*([A-Z][a-z]{2} \d{1,2}, 20\d{2})", text)
        deadline = None
        if dm:
            try:
                deadline = datetime.strptime(dm.group(1), "%b %d, %Y").date().isoformat()
            except Exception:
                deadline = None
        rm = re.search(r"Recruits?:?\s*(\d+)\s*creators", text)
        recruit = int(rm.group(1)) if rm else None
        fl = re.search(r"No Of Followers\s*([\d,]+)\+", text)
        followers = fl.group(1) if fl else ""
        langs = re.search(r"Languages\s*([A-Za-z ,]+?)\s*(?:What you'll need|Requirements)", text)
        lang_txt = langs.group(1).strip() if langs else ""
        lang_ko = {"English": "영어권", "Korean": "한국어"}.get(lang_txt.split(",")[0].strip(), lang_txt)
        bits = []
        if free_txt:
            bits.append("앱 무료 체험")
        if reward:
            bits.append(f"{krw_ko(reward)} 포인트(현금 출금 가능)")
        if followers:
            bits.append(f"팔로워 {followers}+")
        if lang_ko:
            bits.append(lang_ko)
        offer = " · ".join(bits)
        chans = ["틱톡", "릴스", "샤오홍슈"]
        if "YouTube Shorts" in text:
            chans.insert(1, "유튜브")
        out.append(mk(
            src, site, cid, title=title_ko, url=url,
            image="", channels=chans, types=["기타"], regions=["재택"], district="",
            reward=reward, rewardText=(f"{reward:,}원 포인트" if reward else ""),
            offer=offer, applicants=applicants, recruit=recruit,
            deadline=deadline, alwaysOpen=False,
            rewardKind=("원고료 확정" if reward else "제공형"),
            cat_hint="Digital Services & Apps", lang="en", titleOriginal=raw_title,
        ))
    log(f"  soohouse xhs={len(out)} (cards={len(ids)})", verbose)
    return clean_dedup(out)


# ------------------------------------------------------------ 2026-12-23 추가 (포포몬·똑똑리워드·스타일씨·인링크) ----

# 포포몬 CS_type 코드 → 채널. ('BLOG_CLIP'처럼 두 채널이 합쳐진 코드도 각각 잡는다)
POPOMON_CHANNEL_TOKENS = (
    ("YOUTUBE", "유튜브"), ("SHORTS", "유튜브"), ("TIKTOK", "틱톡"), ("REELS", "릴스"),
    ("INSTAGRAM", "인스타그램"), ("CLIP", "클립"), ("BLOG", "블로그"),
)
POPOMON_TYPE = {"visiting": "방문형", "shipping": "배송형", "reporting": "기자단", "buyReview": "구매평"}
POPOMON_CAT_HINT = {"RESTAURANT": "맛집", "CAFE": "카페", "BEAUTY": "뷰티", "FASHION": "패션",
                    "ROOMS": "숙박", "LEISURE": "여가", "LIFE": "생활", "FOOD": "식품", "ETC": ""}


def _popomon_channels(cs_code, cs_text=""):
    code = str(cs_code or "").upper()
    out = []
    for tok, ch in POPOMON_CHANNEL_TOKENS:
        if tok in code and ch not in out:
            out.append(ch)
    if not out:
        out = channel_from_media_text(cs_text)
    if "COUPANG" in code or "SMARTSTORE" in code:
        if "구매평" not in out:
            out.append("구매평")
    return out


def crawl_popomon(verbose=False):
    """포포몬(popomon.com) — 공개 목록 JSON API(/api_p/campaign/fetch_getcampaignlist).
    robots.txt는 /campaign·/campaignDetail 페이지를 막지만 /api_p 목록 API는 허용 경로(로그인 불필요).
    방문(visiting)·배송(shipping)·기자단(reporting)·구매평(buyReview) 4종을 pageNum(시작 오프셋, 12건 단위)으로 순회.
    원고료 C_provide_reward(포인트), 제공가치 C_provision_price(원)."""
    src, site = "popomon", "포포몬"
    api = "https://popomon.com/api_p/campaign/fetch_getcampaignlist"
    hdr = {"Accept": "application/json", "Referer": "https://popomon.com/next/campaign"}
    out = []
    seen_ids = set()
    for big, rtype in (("Lvisiting", "visiting"), ("Pshipping", "shipping"),
                       ("Lvisiting", "reporting"), ("Pshipping", "buyReview")):
        total = None
        off = 0
        while off < 12000 and (total is None or off < total):
            d = http_json(api, params={"searchAlign": "latest", "bigRecruitType": big, "recruitType": rtype,
                                       "interestsFilter": "ALL", "pageNum": off, "snsSubFilter": ""},
                          headers=hdr, sleep=0.12, timeout=25)
            if not d:
                break
            data = d.get("data") or {}
            if total is None:
                total = to_int(data.get("campCount")) or 0
            lst = data.get("contentsData") or []
            if not lst:
                break
            for it in lst:
                cidx = str(it.get("C_idx") or "").strip()
                if not cidx or cidx in seen_ids:
                    continue
                seen_ids.add(cidx)
                end = str(it.get("C_regi_end_date") or "").strip()
                deadline = end[:10] if re.match(r"20\d{2}-\d{2}-\d{2}", end) else None
                if is_expired(deadline):
                    continue
                rtype_item = it.get("C_recruit_type") or rtype
                ctype = [POPOMON_TYPE.get(rtype_item, "기타")]
                code = str(it.get("CS_type") or "").upper()
                if (("COUPANG" in code or "SMARTSTORE" in code) or rtype_item == "buyReview") and "구매평" not in ctype:
                    ctype.append("구매평")
                ch = _popomon_channels(code, it.get("CS_type__text"))
                title = re.sub(r"\s+", " ", str(it.get("C_title") or "")).strip()
                offer = re.sub(r"\s+", " ", str(it.get("C_provision") or "")).strip()
                reg = extract_regions(title) or regions_for_types(ctype, title, offer)
                reward = to_int(it.get("C_provide_reward")) or 0
                val = to_int(it.get("C_provision_price")) or 0
                out.append(mk(
                    src, site, cidx, title=title,
                    url=f"https://popomon.com/campaign/{cidx}",
                    image=it.get("thumb_img") or "",
                    channels=ch, types=ctype, regions=reg,
                    reward=(reward if reward > 0 else (val if val > 0 else None)),
                    rewardText=(fmt_points(reward) if reward > 0 else (f"{val:,}원 상당" if val > 0 else "")),
                    rewardKind=("원고료 확정" if reward > 0 else "제공형"),
                    offer=offer,
                    applicants=to_int(it.get("C_volunteer_count")),
                    recruit=to_int(it.get("C_choice_count")),
                    deadline=deadline, alwaysOpen=(deadline is None),
                    cat_hint=POPOMON_CAT_HINT.get(str(it.get("CT_type") or "").upper(), ""),
                ))
            off += len(lst)
        log(f"  popomon[{rtype}] total={total} collected={len(out)}", verbose)
    log(f"  popomon total={len(out)}", verbose)
    return clean_dedup(out)


DDOK_CHANNEL = {
    "blog": "블로그", "blog_p": "블로그", "blog_pp": "블로그", "influencer_blog": "블로그",
    "instagram_feed": "인스타그램", "instagram_reels": "릴스",
    "youtube_shorts": "유튜브", "youtube_long": "유튜브", "youtube": "유튜브",
    "tiktok": "틱톡", "naver_clip": "클립",
    "purchase_review": "구매평", "purchase_review_self_paid": "구매평",
    "app_review": "구매평", "delivery_service": "구매평",
}
DDOK_CAT_HINT = {"푸드": "식품", "뷰티": "뷰티", "패션": "패션", "리빙": "생활", "생활건강": "생활",
                 "운동/레저": "운동", "여행": "여행", "육아": "생활", "동물/펫": "생활",
                 "IT테크": "생활", "어학/교육": "교육", "자동차": ""}


def _ddok_region_prefix(address):
    """'부산 해운대구 센텀2로 33' → '부산 해운대구' (똑똑리워드 카드 제목 앞 [시도 시군구] 규칙)."""
    parts = re.sub(r"\s+", " ", str(address or "")).strip().split(" ")
    if len(parts) < 2:
        return ""
    a = (parts[0].replace("특별시", "").replace("광역시", "").replace("특별자치시", "")
         .replace("특별자치도", "").replace("도", ""))
    return f"{a} {parts[1]}".strip()


def _ddok_manuscript_fee(c):
    """똑똑리워드 화면의 '원고료' 금액(프론트 by() 계산과 동일).
    snapshotManuscriptFee → 없으면 adFee/additionalManuscriptFee/manuscriptFee 순.
    + 추가 원고료 + 영상구매 원고료(2026-05-11 이후 1만원) + 필수 추가채널 원고료."""
    vi = c.get("visitInfo") or {}
    ad = to_int(c.get("adFee")) or 0
    mf = to_int(vi.get("manuscriptFee")) or 0
    add = to_int(vi.get("additionalManuscriptFee")) or 0
    sm = c.get("snapshotManuscriptFee")
    if sm is not None:
        base = to_int(sm) or 0
    elif ad > 0:
        base = max(0, ad - add) if add > 0 else (mf if mf > 0 else ad)
    elif mf > 0:
        base = mf
    else:
        base = 0
    total = base + add
    if c.get("campaignType") in ("visit", "delivery") and vi.get("videoPurchase"):
        total += 10000 if str(c.get("createdAt") or "")[:10] >= "2026-05-11" else 15000
    rac = c.get("requiredAdditionalChannels")
    if isinstance(rac, str):
        try:
            rac = json.loads(rac)
        except Exception:
            rac = None
    if isinstance(rac, list):
        for r in rac:
            if isinstance(r, dict):
                total += to_int(r.get("manuscriptFee")) or 0
    return total


def crawl_ddok(verbose=False):
    """똑똑리워드(ddok.it) — 공개 캠페인 목록 API(/api/campaigns, 커서 페이지네이션, 로그인 없음).
    모집중(status=recruiting, 모집마감 >= 오늘)만. 원고료 = snapshotManuscriptFee(+추가 원고료 등)."""
    src, site = "ddok", "똑똑리워드"
    api = "https://ddok.it/api/campaigns"
    hdr = {"Accept": "application/json", "Referer": "https://ddok.it/"}
    out = []
    cursor = None
    for _ in range(20):
        params = {"limit": 100}
        if cursor:
            params["cursor"] = cursor
        d = http_json(api, params=params, headers=hdr, sleep=0.2, timeout=25)
        if not d:
            break
        lst = d.get("campaigns") or []
        if not lst:
            break
        for c in lst:
            if (c.get("status") or "").lower() != "recruiting":
                continue
            deadline = str(c.get("recruitDeadline") or c.get("deadline") or "")[:10] or None
            if deadline and is_expired(deadline):
                continue
            vi = c.get("visitInfo") or {}
            deal = str(c.get("dealNumber") or c.get("id") or "").strip()
            if not deal:
                continue
            name = str(vi.get("companyName") or c.get("title") or "").strip()
            if c.get("campaignType") == "visit":
                prefix = _ddok_region_prefix(vi.get("address"))
                title = f"[{prefix}] {name}" if prefix else name
            else:
                title = name
            offer_lines = [ln.strip() for ln in str(vi.get("experienceBenefits") or "").splitlines() if ln.strip()]
            offer = offer_lines[0] if offer_lines else ""
            ctype = {"delivery": "배송형", "visit": "방문형", "press": "기자단"}.get(c.get("campaignType"))
            types = [ctype] if ctype else ["기타"]
            chs = c.get("channels") or []
            ch = []
            for x in chs:
                mapped = DDOK_CHANNEL.get(str(x))
                if mapped and mapped not in ch:
                    ch.append(mapped)
            if any(str(x).startswith("purchase_review") for x in chs) and "구매평" not in types:
                types.append("구매평")
            addr = str(vi.get("address") or "")
            reg = extract_regions(addr) if addr else []
            region_txt = str(c.get("region") or "")
            if not reg and region_txt:
                first = region_txt.split("·")[0].strip()
                first = re.sub(r"(특별시|광역시|특별자치시|특별자치도)$", "", first)
                if first in REGION_ORDER:
                    reg = [first]
            if not reg:
                reg = regions_for_types(types, title, offer)
            district = region_txt.split("·", 1)[1].strip() if "·" in region_txt else ""
            fee = _ddok_manuscript_fee(c)
            out.append(mk(
                src, site, deal, title=title,
                url=f"https://ddok.it/campaigns/{deal}",
                image=c.get("thumbnailUrl") or "",
                channels=ch, types=types, regions=reg, district=district,
                reward=fee or None, rewardText=(f"{fee:,}원" if fee else ""),
                rewardKind=("원고료 확정" if fee > 0 else "제공형"),
                offer=offer,
                applicants=to_int(c.get("currentApplicants")),
                recruit=to_int(c.get("maxInfluencers")),
                deadline=deadline, alwaysOpen=False,
                cat_hint=DDOK_CAT_HINT.get(str(c.get("category") or ""), ""),
            ))
        cursor = d.get("nextCursor")
        if not cursor:
            break
    log(f"  ddok total={len(out)}", verbose)
    return clean_dedup(out)


STYLEC_SNS = {"instagram": "인스타그램", "instagramreels": "릴스", "instagramstory": "인스타그램",
              "naverblog": "블로그", "blog": "블로그", "naverclip": "클립",
              "youtubeshorts": "유튜브", "youtube": "유튜브", "tiktok": "틱톡"}


def crawl_stylec(verbose=False):
    """스타일씨(stylec.co.kr) — 공개 목록 API(api2.stylec.co.kr:6439/v1/trial, count=50, include_finish=false).
    로그인 없이 조회 가능. tr_cashback_amt(캐시 C)가 원고료/캐시백, it_price=상품가.
    ※ 비표준 포트(6439)라 이 작업 환경에서는 아웃바운드가 막혀 있고 GitHub Actions 러너에서 직접 수집한다."""
    src, site = "stylec", "스타일씨"
    api = "https://api2.stylec.co.kr:6439/v1/trial"
    hdr = {"Accept": "application/json", "Referer": "https://www.stylec.co.kr/trials/"}
    out = []
    total = None
    page = 1
    while page <= 60:
        d = http_json(api, params={"order": "default", "page": page, "count": 50, "include_finish": "false"},
                      headers=hdr, sleep=0.12, timeout=25)
        if not d:
            break
        data = d.get("data") or {}
        lst = data.get("data") or []
        if total is None:
            total = to_int(data.get("Total")) or 0
        if not lst:
            break
        for it in lst:
            wid = it.get("wr_id")
            if not wid:
                continue
            finday = str(it.get("finday") or it.get("tr_recruit_finish") or "")
            deadline = finday[:10] if re.match(r"20\d{2}-\d{2}-\d{2}", finday) else None
            if is_expired(deadline):
                continue
            title = re.sub(r"\s+", " ", str(it.get("wr_subject") or "")).strip()
            label = str(it.get("wr_type_label") or "").strip()
            ca = str(it.get("ca_name") or "").strip()
            types = []
            if "구매평" in label:
                types.append("구매평")
            if ca in ("방문", "배달") or "방문" in label:
                types.append("방문형")
            if ca == "제품" and "구매평" not in types:
                types.append("배송형")
            if "미션" in label and not types:
                types.append("기타")
            if not types:
                types.append("기타")
            sns = str(it.get("sns_type") or "").lower()
            ch = [STYLEC_SNS[sns]] if sns in STYLEC_SNS else []
            if not ch and "구매평" in types:
                ch = ["구매평"]
            cash = to_int(it.get("tr_cashback_amt")) or 0
            price = to_int(it.get("it_price")) or 0
            extra = max(0, cash - price)
            offer_bits = [ca, label]
            if extra > 0:
                offer_bits.append(f"추가지급 +{extra:,}C")
            offer = " · ".join([b for b in offer_bits if b])
            reg = extract_regions(title) or regions_for_types(types, title, it.get("wr_8") or "")
            link = str(it.get("link") or f"/trials/{wid}")
            out.append(mk(
                src, site, wid, title=title,
                url=f"https://www.stylec.co.kr{link}" if link.startswith("/") else link,
                image=it.get("img") or "",
                channels=ch, types=types, regions=reg,
                reward=cash or None,
                rewardText=(f"{cash:,}C" if cash else ""),
                rewardKind=("원고료 확정" if cash > 0 else "제공형"),
                offer=offer,
                applicants=to_int(it.get("tr_enroll_cnt")),
                recruit=to_int(it.get("tr_recruit_max")),
                deadline=deadline, alwaysOpen=False,
            ))
        page += 1
        if total and (page - 1) * 50 >= total:
            break
    log(f"  stylec total={len(out)}", verbose)
    return clean_dedup(out)


INLINK_SNS = {"coupang": "구매평", "smartstore": "구매평", "gmarket": "구매평", "etc": "구매평",
              "instagram": "인스타그램", "instagram_reels": "릴스", "instagram_feed": "인스타그램",
              "naver_blog": "블로그", "blog": "블로그", "naver_clip": "클립",
              "youtube": "유튜브", "tiktok": "틱톡"}


def _rsc_payload(html_text):
    """Next.js RSC(self.__next_f.push) 문자열을 이어 붙여 반환."""
    parts = []
    for m in re.finditer(r'self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)', html_text):
        try:
            parts.append(json.loads('"' + m.group(1) + '"'))
        except Exception:
            pass
    return "".join(parts)


def crawl_inlink(verbose=False):
    """인링크(inlink.to) — /campaigns SSR 첫 페이지(30건)의 Next.js RSC initialCampaigns.
    robots.txt가 /api/를 막고 있어 페이지네이션 API는 쓰지 않는다(SSR 첫 페이지만 수집)."""
    src, site = "inlink", "인링크"
    r = http_get("https://inlink.to/campaigns", sleep=0.3, timeout=25)
    if r is None:
        return []
    text = _rsc_payload(r.text)
    idx = text.find('initialCampaigns":')
    if idx < 0:
        log("  inlink: initialCampaigns not found", verbose)
        return []
    try:
        arr, _ = json.JSONDecoder().raw_decode(text[idx + len('initialCampaigns":'):])
    except Exception:
        return []
    out = []
    for it in arr or []:
        num = it.get("campaign_number") or it.get("id")
        if not num:
            continue
        deadline = iso_to_kst_date(it.get("request_end_at"))
        if is_expired(deadline):
            continue
        title = re.sub(r"\s+", " ", str(it.get("title") or "")).strip()
        brand = str(it.get("brand_name") or "").strip()
        if brand and brand not in title:
            title = f"[{brand}] {title}"
        ctype = str(it.get("campaign_type") or "")
        dtype = str(it.get("delivery_type") or "")
        types = []
        if ctype == "shopping_review" or dtype == "online_purchase":
            types.append("구매평")
        if dtype == "delivery":
            types.append("배송형")
        if dtype == "visit":
            types.append("방문형")
        if not types:
            types.append("기타")
        sns = str(it.get("sns_platform") or "").lower()
        ch = [INLINK_SNS[sns]] if sns in INLINK_SNS else []
        if "구매평" in types and "구매평" not in ch:
            ch.append("구매평")
        offer = re.sub(r"\s+", " ", str(it.get("product_info") or "")).strip()
        reward = to_int(it.get("reward_per_person")) or 0
        reg = extract_regions(title) or regions_for_types(types, title, offer)
        out.append(mk(
            src, site, num, title=title,
            url=f"https://inlink.to/campaigns/{num}",
            image=it.get("thumbnail_url") or "",
            channels=ch, types=types, regions=reg,
            reward=reward or None, rewardText=(fmt_points(reward) if reward else ""),
            rewardKind=("원고료 확정" if reward > 0 else "제공형"),
            offer=offer,
            applicants=to_int(it.get("applicants_count")),
            recruit=to_int(it.get("max_applicants")),
            deadline=deadline, alwaysOpen=False,
        ))
    log(f"  inlink total={len(out)}", verbose)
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
    "tagby": crawl_tagby,
    "weu": crawl_weu,
    "reviewus": crawl_reviewus,
    "wereview": crawl_wereview,
    "revu": crawl_revu,
    "ondakr": crawl_ondakr,
    "pickly": crawl_pickly,
    "infly": crawl_infly,
    "soohouse": crawl_soohouse,
    "popomon": crawl_popomon,
    "ddok": crawl_ddok,
    "stylec": crawl_stylec,
    "inlink": crawl_inlink,
}

SITE_META = {
    "reviewnote": "리뷰노트", "ringble": "링블", "brandazine": "브랜더진", "dinnerqueen": "디너의여왕",
    "assaview": "아싸뷰", "reviewwave": "리뷰웨이브", "bloglab": "블로그랩", "modootogether": "모두모여체험단",
    "mrblog": "미블", "inpock": "인포크딜", "tagby": "태그바이", "weu": "위뷰", "reviewus": "리뷰어스",
    "wereview": "위리뷰", "revu": "레뷰",
    "ondakr": "온다코리아", "pickly": "피클리", "infly": "Infly Korea", "soohouse": "Soo House",
    "popomon": "포포몬", "ddok": "똑똑리워드", "stylec": "스타일씨", "inlink": "인링크",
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
