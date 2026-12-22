#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Probe campagin sites: HTTP status, size, title, simple crawlability signals.

Usage: python3 scripts/probe_sites.py [sites_from_blog.json] [out.json]
"""
import json, re, sys, time
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0 Safari/537.36")

def probe(site):
    url = site["url"]
    out = {"num": site.get("num"), "name": site["name"], "url": url,
           "section": site.get("section"), "status_note": site.get("status_note")}
    t0 = time.time()
    try:
        r = requests.get(url, headers={"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9"},
                         timeout=15, allow_redirects=True)
        out["http"] = r.status_code
        out["final_url"] = r.url
        out["bytes"] = len(r.content)
        ctype = r.headers.get("content-type", "")
        out["ctype"] = ctype.split(";")[0]
        text = r.text if "text" in ctype or "json" in ctype else ""
        m = re.search(r"<title[^>]*>(.*?)</title>", text, re.S | re.I)
        out["title"] = re.sub(r"\s+", " ", m.group(1)).strip()[:120] if m else None
        out["has_api_hint"] = bool(re.search(r"/api/|api\.|graphql", text, re.I))
        out["is_spa"] = bool(re.search(r"__NEXT_DATA__|id=\"__next\"|id=\"app\"|ng-app|vite|webpack", text, re.I))
        out["len_text"] = len(re.sub(r"<[^>]+>", " ", text))
        out["server"] = r.headers.get("server")
    except Exception as e:
        out["error"] = type(e).__name__ + ": " + str(e)[:160]
    out["elapsed"] = round(time.time() - t0, 2)
    return out

def main():
    src = sys.argv[1] if len(sys.argv) > 1 else "sites_from_blog.json"
    dst = sys.argv[2] if len(sys.argv) > 2 else "probe_results.json"
    sites = json.load(open(src, encoding="utf-8"))
    results = []
    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(probe, s): s for s in sites}
        for f in as_completed(futs):
            results.append(f.result())
    results.sort(key=lambda x: x["num"])
    json.dump(results, open(dst, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    for r in results:
        print(f'{r["num"]:>3} {str(r.get("http","-")):>4} {r.get("bytes",0):>7} {r.get("name","")[:16]:<18} '
              f'{str(r.get("title") or r.get("error",""))[:70]}')

if __name__ == "__main__":
    main()
