#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build sites.json: 171 sites extracted from yexnax blog notice + supplemental major sites.

Inputs (in repo):
  raw/sites_from_blog.json  - parsed from https://m.blog.naver.com/yexnax/221986096185
  raw/probe_results.json    - HTTP probe result of each site (scripts/probe_sites.py)
Output:
  sites.json
"""
import json
import os
from datetime import datetime, timezone, timedelta

KST = timezone(timedelta(hours=9))
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SECTION_LABELS = {
    "paid_brand": "★ 원고료 · 유료 광고 / 대형 브랜드 협업 (웹 지원 가능)",
    "app_only": "▷ 어플 전용 유료 협업 · 체험단 (지원은 앱에서)",
    "fashion_beauty": "✿ 패션 · 뷰티 · 시딩 · 고단가 제품 협찬 (웹)",
    "general": "✦ 일반 종합 블로그 · 인스타 체험단 (웹)",
    "global": "✈ 글로벌 · 해외 크리에이터 협업 (샤오홍슈 · 틱톡 · 유튜브)",
    "dormant": "⏸ 휴면 · 확인불가 · 사이트 변경",
    "dead": "✕ 접속불가 · 도메인만료 · 운영종료",
}

# Crawl metadata for sites we actually integrated (v1 crawler: scripts/crawl.py)
SUPPORTED = {
    2: dict(method="json_api", endpoint="https://api.weble.net/v1/campaigns/{deadline,high-selection,premier,trending,upcoming}?limit=100&page=1",
            note="공개 기획전 API 5종(로그인 없음). 전체 목록 /v1/campaigns 는 401(로그인 필요). 모집중(status=REQUEST, 신청기간 내)만 추림. 레뷰 포인트·원고료·프리미어 캠페인 포함"),
    4: dict(method="json_api", endpoint="https://www.reviewnote.co.kr/api/v2/campaigns?page={page}",
            note="공개 JSON API(limit 16/page). status=SELECT만 모집중. 필드: title, channel, sort, infPoint, infNum, applicantCount, city, sido.name, offer, imageKey, applyEndAt"),
    8: dict(method="json_api", endpoint="POST https://www.wereview.fun/api/campaign/search?sort=pinned,desc&sort=campaignStatusSequence,asc&page={page}&size=100 (body {\"campaignStatus\":\"APPLY\"})",
            note="공개 검색 API(로그인 없음). 모집중(APPLY)만. 원고료(rewardAmount)·제품가(itemValue)·매체(REELS/SHORTS/CLIP)·체험유형·매장주소(addressDepth1~3) 포함"),
    26: dict(method="ssr_html+detail", endpoint="https://promo.bzine.co/campaigns?page={page} (detail: /campaigns/{slug})",
             note="Next.js SSR 카드 + 상세 페이지 텍스트(채널·제공방식·협업비·마감일). robots: /·/campaigns 허용"),
    27: dict(method="json_api+detail", endpoint="https://tagby.io/api/tagby/campaign/list/biz?sort=RECENT&page={page}&size=50 (X-Api-Version: v2) + POST https://tagby.io/api/sync/campaign/info/public/",
             note="공개 목록·상세 API(로그인 없음). 외부 연동(is_external) 제외, 태그바이 자체 캠페인만. 현금 리워드(cash_reward/reward_point)·SNS 채널·방문주소·배송/방문 유형·상시(is_endless) 포함"),
    46: dict(method="ajax_html", endpoint="https://dinnerqueen.net/taste + https://dinnerqueen.net/taste/taste_list?ct=&area1=전국&page={page}",
             note="목록 AJAX가 JSON {layout: html}. 카드에 지역·채널·포인트·신청/모집·D-day 포함. robots: * Allow /"),
    47: dict(method="ssr_html_homepage", endpoint="https://www.mrblog.net/",
             note="홈 카드만 수집(목록 /campaigns·상세는 로그인 필요). area·subject·desc·D-day·신청/모집"),
    52: dict(method="ssr_html", endpoint="https://www.ringble.co.kr/category/{832,829,1048,834,1015}?page={page}",
             note="Next.js SSR 카드(.rn-k). 유형·채널·제목·제공내역·마감·신청/모집·포인트 포함. 2026-12-23 인스타 카테고리(1015) 추가. robots: /campaign 허용, /api·/search 금지"),
    72: dict(method="ajax_json", endpoint="https://www.reviewwave.kr/campaign_list.php?json=list&orderby=cp_id&page={page}",
             note="공개 JSON 목록(20/page, last_page). cp_type·cp_point·cp_media_*·cp_order·cp_recruit·cp_day 포함"),
    78: dict(method="ajax_json", endpoint="https://assaview.co.kr/campaign_list.php?json=list&page={page}",
             note="공개 JSON 목록(20/page). cp_type·cp_point·cp_countdown·cp_is_open·cp_media_*·신청/모집 포함"),
    90: dict(method="ajax_json", endpoint="https://modootogether.com/campaign_list.php?json=list&orderby=cp_order&page={page}",
             note="공개 JSON 목록. 전체 건수에 마감 캠페인이 많아 모집중(cp_day≠모집마감)만 몇 페이지 훑어 추림"),
    92: dict(method="ajax_json", endpoint="https://bloglab.kr/campaign_list.php?json=list&page={page}",
             note="공개 JSON 목록(최대 200/page). cp_type·cp_point·cp_media_*·신청/모집·D-day 포함"),
    104: dict(method="ajax_json", endpoint="https://reviewus.co.kr/review_campaign_list.php?json=list&page={page}",
             note="공개 JSON 목록(스크롤 AJAX와 동일 엔드포인트). cp_media_*·cp_point_cut·cp_order_cut/cp_recruit_cut·cp_day(D-Day N) 포함"),
    7: dict(method="json_api", endpoint="https://popomon.com/api_p/campaign/fetch_getcampaignlist?bigRecruitType=Lvisiting|Pshipping&recruitType=visiting|shipping|reporting|buyReview&pageNum={offset} (12건씩)",
            note="공개 목록 API(로그인 없음). robots.txt는 /campaign·/campaignDetail 페이지를 막지만 /api_p 목록 API는 허용 경로. 방문·배송·기자단·구매평 4종. C_provide_reward(포인트 원고료)·C_provision_price(제공가치)·CS_type(채널)·C_recruit_type(유형)·C_regi_end_date·C_volunteer_count/C_choice_count 포함"),
    11: dict(method="ssr_html", endpoint="https://inlink.to/campaigns (Next.js RSC initialCampaigns, 첫 페이지 30건)",
             note="SSR 첫 페이지 30건만 수집(robots.txt가 /api/를 막아 페이지네이션 API는 미사용). reward_per_person(포인트)·product_info·sns_platform·campaign_type/delivery_type·request_end_at·applicants_count/max_applicants 포함"),
    34: dict(method="json_api", endpoint="https://ddok.it/api/campaigns?limit=100&cursor={nextCursor}",
             note="똑똑체험단(똑똑마케팅) = 똑똑리워드(ddok.it). 공개 목록 API(커서 페이지네이션, 로그인 없음). 모집중(status=recruiting)만. 원고료=snapshotManuscriptFee(+추가원고료·영상구매·필수 추가채널), 최대 11만원. 제공내역·채널·유형·지역·신청/모집 포함"),
    38: dict(method="json_api", endpoint="https://api2.stylec.co.kr:6439/v1/trial?order=default&page={page}&count=50&include_finish=false",
             note="공개 목록 API(로그인 없음, 50건/page). tr_cashback_amt(캐시 C)·it_price·wr_type_label(페이백/구매평/제공형)·sns_type·ca_name·tr_enroll_cnt/tr_recruit_max·finday 포함. 비표준 포트(6439)라 GitHub Actions 러너에서 수집"),
}

SUPPLEMENTAL = [
    dict(id="revu_select", name="레뷰 셀렉트", url="https://select.revu.net/", section="supplement_app",
         status="active", crawl=dict(supported=False, method="spa_login", endpoint=None, robots="allowed",
         note="레뷰코퍼레이션의 서칭·제안형(매크로/전문 인플루언서) 서비스. 웹·앱 로그인/권한 필요 — v1 미수집")),
    dict(id="inpock", name="인포크딜 (릴스타)", url="https://link.inpock.co.kr/admin/offer/public/campaign/official", section="supplement_paid",
         status="active", crawl=dict(supported=True, method="next_data_json",
         endpoint="https://link.inpock.co.kr/admin/offer/public/campaign/official?page={page}",
         robots="allowed",
         note="Next.js __NEXT_DATA__.initialCampaignList (JSON). 릴스 위주 유료 캠페인(20~30만원 리워드), reward_amount·recruitment_count·application_count·recruitment_close_at·status(RECRUITING) 포함")),
    dict(id="weu", name="위뷰 (WE:U)", url="https://weu.kr/ko-kr/campaignlist", section="supplement_general",
         status="active", crawl=dict(supported=True, method="ssr_html",
         endpoint="https://weu.kr/ko-kr/campaignlist?page={page} (page=N은 1~N 누적 렌더링)",
         robots="allowed",
         note="SSR 카드(data-testid=campaign-card). 방문형 추첨 위주. 제목·제공내역·지역(시·도·권역)·채널·D-day·신청/정원·포인트(+P) 포함. 로그인 없이 조회")),
    dict(id="castik", name="캐스틱", url="https://castik.co.kr/", section="supplement_paid",
         status="active", crawl=dict(supported=False, method="spa", endpoint=None, robots="allowed",
         note="캐스팅·오디션 플랫폼(크리에이터/모델/배우). SPA — 공개 목록 API 미확인, v1 미수집")),
    dict(id="supermembers", name="슈퍼멤버스", url="https://www.supermembers.co.kr/", section="supplement_general",
         status="active", crawl=dict(supported=False, method="app_only", endpoint=None, robots="allowed",
         note="블로거용은 앱 전용(당일 방문 체험단·영수증 리뷰). 홈페이지는 광고주용 — v1 미수집")),
    dict(id="08liter", name="공팔리터 (08L)", url="https://www.08liter.com/", section="supplement_paid",
         status="active", crawl=dict(supported=False, method="spa", endpoint=None, robots="allowed",
         note="인스타·SNS 소셜에디터 체험 플랫폼. SSR 확인 필요 — v1 미수집")),
    dict(id="talktalk_busan", name="부산톡톡체험단 (톡톡체험단)", url="https://member.xn--or3bi2d05ua.com/", section="supplement_general",
         status="active", crawl=dict(supported=False, method="ssr_html", endpoint=None, robots="allowed",
         note="부산/경남 지역 블로그·방문 체험단(당일 발표). 지역 한정이라 v1 미수집 후보")),
    dict(id="inflexer", name="인플렉서 (INFLEXER)", url="https://inflexer.net/", section="supplement_aggregator",
         status="active", crawl=dict(supported=False, method="spa_shell", endpoint=None, robots="allowed",
         note="체험단 통합검색 메타 사이트(40여 플랫폼, 4만건). SPA 껍데기(2.9KB) — 경쟁 참고용, 크롤링 대상 아님")),
    dict(id="moaview", name="모아뷰", url="https://moaview.co.kr/", section="supplement_aggregator",
         status="active", crawl=dict(supported=False, method="unknown", endpoint=None, robots="allowed",
         note="체험단 사이트 모아보기/지도형 메타 사이트 — 참고용")),
    dict(id="briter", name="브리터 (Briter)", url="https://briter.co.kr/experience-list", section="supplement_aggregator",
         status="active", crawl=dict(supported=False, method="ssr_html", endpoint=None, robots="allowed",
         note="체험단 리스트 디렉토리(사이트 목록 안내) — 참고용")),
    dict(id="reviewtiful", name="리뷰티풀 (Reviewtiful)", url="https://reviewtiful.shop/", section="supplement_aggregator",
         status="geo_blocked", crawl=dict(supported=False, method="geo_blocked", endpoint=None, robots="unknown",
         note="해외 IP 접속 차단(503/안내문). 국내에서만 접속 가능한 통합검색 메타 사이트 — UI 분석은 Wayback(2025-07) 기준")),
]

# human notes for active blog sites that are NOT auto-crawled yet (why)
MANUAL_NOTES = {
    1: ("login_required", "네이버 브랜드커넥트 — 네이버 로그인·브랜드/크리에이터 승인 필요"),
    2: ("spa", "Angular SPA. 로그인 없이 목록 일부 조회 가능하나 공개 API 미확인 — v2 후보"),
    3: ("spa", "AI 매칭 플랫폼 SPA — 로그인/프로필 필요"),
    5: ("unknown", "인품사 — 공개 JSON(/campaign/search_list.json, HTTP 201, 전체 663건) 확인. 2026-12-23 기준 모집중 0건(최근 마감 12-14)이고 원고료 필드 없음(pumPoint 0)이라 수집기 미추가"),
    6: ("spa", "껍데기 3KB — JS 렌더링"),
    8: ("spa", "숏폼 캠페인 사이트, SPA — v2 후보"),
    9: ("error", "SSL 오류(접속 불가)"),
    10: ("spa", "JS 렌더링 추정"),
    11: ("spa", "대형 SPA(1.2MB) — API 조사 필요"),
    12: ("spa", "SPA 껍데기"),
    13: ("spa", "SPA(1MB) — v2 후보"),
    14: ("unknown", "SSR 177KB — v2 후보"),
    15: ("spa", "SPA — v2 후보"),
    16: ("unknown", "인플리 — SSR 70KB, v2 후보"),    17: ("spa", "껍데기 3KB"),
    18: ("unknown", "SSR 114KB — v2 후보"),
    19: ("unknown", "SSR 355KB — v2 후보"),
    20: ("unknown", "SSR 74KB — v2 후보"),
    21: ("unknown", "SSR 812KB — v2 후보"),
    27: ("spa_nuxt", "Nuxt3 SPA. SSR 응답에 필터 설정만 포함, 목록은 API 호출 — v2 후보"),
    28: ("blocked", "Cloudflare 403 (Just a moment) — 자동 수집 차단"),
    29: ("spa", "SPA — v2 후보"),
    30: ("spa", "SPA — v2 후보"),
    31: ("app_only", "오늘룩 — Next.js(앱 라우터). 웹은 브랜드 소개·지원 안내만 있고 크리에이터 캠페인 목록은 앱 전용(공개 목록 API 없음). api20.nmodelin.com은 /business/contact(광고주 문의)만 사용 — 2026-12-22 확인"),
    32: ("spa", "SPA — v2 후보"),
    33: ("error", "홈페이지 404(경로 변경 추정)"),
    34: ("unknown", "SSR 16KB — v2 후보"),
    35: ("unknown", "SSR 200KB — v2 후보"),
    36: ("spa", "SPA — v2 후보"),
    37: ("error", "응답 53바이트(빈 페이지)"),
    39: ("blocked", "올리브영 403 봇 차단"),
    40: ("unknown", "SSR 92KB — v2 후보"),
    41: ("blocked", "HTTP 202 빈 응답(봇 확인) — 차단"),
    42: ("spa", "SPA — v2 후보"),
    43: ("unknown", "SSR 78KB — v2 후보"),
    44: ("spa", "SPA — v2 후보"),
    45: ("spa", "SPA — v2 후보"),
    48: ("robots_disallow", "robots.txt가 /pr 경로 수집 금지 — 미수집(존중)"),
    49: ("robots_disallow", "robots.txt Disallow: / (Allow: /$만) — 미수집(존중)"),
    50: ("unknown", "다나와 이벤트 SSR 253KB — v2 후보"),
    51: ("spa", "껍데기 761바이트"),
    53: ("unknown", "SSR 115KB — v2 후보"),
    54: ("spa", "껍데기 766바이트"),
    55: ("naver_blog", "네이버 블로그형(blog.naver.com/domingom8) — RSS로 확인 가능, v2 후보"),
    56: ("blocked", "Cloudflare 403 — 자동 수집 차단"),
    57: ("unknown", "SSR 141KB — v2 후보"),
    58: ("spa", "껍데기 13KB — JS 렌더링"),
    59: ("unknown", "르뷰/쉘위 — SSR 187KB, API 힌트 있음 — v2 후보"),
    60: ("unknown", "SSR 86KB — v2 후보"),
    61: ("unknown", "SSR 97KB — v2 후보"),
    62: ("spa", "껍데기 765바이트"),
    63: ("unknown", "SSR 413KB — v2 후보"),
    64: ("timeout", "연결 타임아웃(해외 IP 차단 추정)"),
    65: ("error", "응답 90바이트"),
    66: ("timeout", "연결 타임아웃"),
    67: ("unknown", "SSR 3.9KB — v2 후보"),
    68: ("unknown", "SSR 15KB — v2 후보"),
    69: ("unknown", "SSR 146KB — v2 후보"),
    70: ("spa", "껍데기 769바이트"),
    71: ("unknown", "SSR 68KB — v2 후보"),
    73: ("timeout", "연결 타임아웃"),
    74: ("spa", "껍데기 2.9KB"),
    75: ("unknown", "SSR 77KB — v2 후보"),
    76: ("naver_blog", "네이버 블로그형(blog.naver.com/show2217)"),
    77: ("naver_blog", "네이버 블로그형(blog.naver.com/winwinmkt)"),
    79: ("spa", "껍데기 760바이트"),
    80: ("error", "SSL 오류"),
    81: ("robots_disallow", "robots.txt가 /campaign/ 경로 수집 금지 — 미수집(존중)"),
    82: ("blocked", "Access blocked"),
    88: ("unknown", "투잡커넥트(gnuboard) SSR 439KB — v2 후보"),
    89: ("spa_nuxt", "Nuxt3 SPA(window.__NUXT__ config만) — v2 후보"),
    91: ("naver_blog", "네이버 블로그형"),
    93: ("naver_blog", "네이버 블로그형"),
    94: ("spa", "SPA(api 힌트) — v2 후보"),
    95: ("spa", "SPA — v2 후보"),
    96: ("blocked", "403 (접속 제한)"),
    97: ("timeout", "연결 타임아웃"),
    98: ("unknown", "SSR 4.6KB — v2 후보"),
    99: ("unknown", "SSR 80KB — v2 후보"),
    100: ("unknown", "마녀체험단 SSR 130KB — 목록 대부분 마감, v2 후보"),
    101: ("unknown", "리얼리뷰 SSR 134KB — v2 후보"),
    102: ("unknown", "SSR 4.8KB — v2 후보"),
    103: ("timeout", "연결 타임아웃"),
    104: ("unknown", "리뷰어스 SSR 163KB(api 힌트) — v2 후보"),
    105: ("unknown", "SSR 32KB — v2 후보"),
    106: ("unknown", "SSR 108KB(api 힌트) — v2 후보"),
    107: ("unknown", "스튜디오쉘위 = 르뷰와 동일 페이지"),
    108: ("unknown", "SSR 50KB(api 힌트) — v2 후보"),
}


def main():
    sites = json.load(open(os.path.join(BASE, "raw", "sites_from_blog.json"), encoding="utf-8"))
    probe = {p["num"]: p for p in json.load(open(os.path.join(BASE, "raw", "probe_results.json"), encoding="utf-8"))}

    name_overrides = {46: "디너의여왕", 34: "똑똑리워드"}
    out = []
    for s in sites:
        num = s["num"]
        p = probe.get(num, {})
        entry = {
            "id": None,
            "name": name_overrides.get(num, s["name"]),
            "url": s["url"],
            "origin": "blog",
            "blog_num": num,
            "section": s["section"],
            "section_label": SECTION_LABELS[s["section"]],
            "status": None,
            "http_status": p.get("http") if not p.get("error") else None,
            "crawl": None,
        }
        if s["section"] == "dead":
            entry["status"] = "dead"
            entry["crawl"] = dict(supported=False, method="dead", endpoint=None, robots="unknown",
                                  note=s.get("status_note") or "접속불가·운영종료")
        elif s["section"] == "dormant":
            entry["status"] = "dormant"
            entry["crawl"] = dict(supported=False, method="dormant", endpoint=None, robots="unknown",
                                  note="휴면/확인불가/사이트 변경 — " + (s.get("status_note") or "목록 상 휴면 분류"))
        elif s["section"] == "global":
            entry["status"] = "active"
            entry["crawl"] = dict(supported=False, method="global_platform", endpoint=None, robots="unknown",
                                  note="해외/글로벌 플랫폼(샤오홍슈·틱톡·유튜브·LTK 등) — 개별 로그인/앱 필요, v1 미수집")
        elif num in SUPPORTED:
            entry["status"] = "active"
            entry["crawl"] = dict(supported=True, robots="allowed", **SUPPORTED[num])
        else:
            method, note = MANUAL_NOTES.get(num, ("unknown", "구조 미확인 — v2 후보"))
            entry["status"] = "active"
            entry["crawl"] = dict(supported=False, method=method, endpoint=None,
                                  robots=("disallow" if method == "robots_disallow" else "unknown"),
                                  note=note)
        out.append(entry)

    # supplemental sites
    for sup in SUPPLEMENTAL:
        out.append({
            "id": sup["id"],
            "name": sup["name"],
            "url": sup["url"],
            "origin": "supplement",
            "blog_num": None,
            "section": sup["section"],
            "section_label": {
                "supplement_paid": "☆ 보강: 유료 협업·고단가 플랫폼",
                "supplement_general": "☆ 보강: 종합·지역 체험단",
                "supplement_app": "☆ 보강: 앱·제안형 서비스",
                "supplement_aggregator": "☆ 보강: 체험단 통합검색·디렉토리(참고)",
            }[sup["section"]],
            "status": sup["status"],
            "http_status": None,
            "crawl": sup["crawl"],
        })

    # stable ids
    for e in out:
        if e["id"] is None:
            if e["origin"] == "blog":
                e["id"] = f"blog-{e['blog_num']:03d}"
            else:
                e["id"] = e["name"]

    supported = [e for e in out if e["crawl"]["supported"]]
    doc = {
        "generated_at": datetime.now(KST).isoformat(timespec="seconds"),
        "blog_source": {
            "url": "https://blog.naver.com/yexnax/221986096185",
            "mobile_url": "https://m.blog.naver.com/yexnax/221986096185",
            "title": "[공지] 블로그 인스타 체험단·협찬 리스트 171개",
            "category": "정보",
            "published": "2020-06-01 13:23 KST",
            "post_log_no": 221986096185,
            "parsed_count": 171,
        },
        "counts": {
            "from_blog": sum(1 for e in out if e["origin"] == "blog"),
            "supplement": sum(1 for e in out if e["origin"] == "supplement"),
            "total": len(out),
            "crawl_supported": len(supported),
            "active": sum(1 for e in out if e["status"] == "active"),
            "dormant": sum(1 for e in out if e["status"] == "dormant"),
            "dead": sum(1 for e in out if e["status"] == "dead"),
        },
        "sites": out,
    }
    json.dump(doc, open(os.path.join(BASE, "sites.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("sites.json:", doc["counts"])
    for e in supported:
        print("  crawl:", e["name"], e["crawl"]["method"], e["crawl"]["endpoint"])


if __name__ == "__main__":
    main()
