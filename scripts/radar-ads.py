"""Read the supported Meta and TikTok ad archives without a browser session."""
import argparse
import json
import os
import re
from datetime import date, timedelta
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1] / "creative-vault"
META_FIELDS = "id,page_name,ad_creative_bodies,ad_delivery_start_time,ad_delivery_stop_time,publisher_platforms,eu_total_reach"
TIKTOK_FIELDS = "ad.id,ad.first_shown_date,ad.last_shown_date,ad.status,ad.reach,ad.videos,ad.image_urls,advertiser.business_name,advertiser.paid_for_by"
TIKTOK_DETAIL_FIELDS = "ad.id,ad.title,ad.external_url,ad.call_to_action,ad.advertising_objective,ad.reach,ad.videos,ad.image_urls,advertiser.business_name,advertiser.paid_for_by,ad_group.targeting_info"


def tiktok_token():
    key = os.environ.get("TIKTOK_CLIENT_KEY")
    secret = os.environ.get("TIKTOK_CLIENT_SECRET")
    if not key or not secret:
        return None
    data = urlencode({"client_key": key, "client_secret": secret, "grant_type": "client_credentials"}).encode()
    req = Request("https://open.tiktokapis.com/v2/oauth/token/", data=data,
                  headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urlopen(req, timeout=25) as response:
            token = json.load(response).get("access_token")
    except HTTPError as error:
        raise RuntimeError(f"TikTok token isteği HTTP {error.code} döndürdü.") from None
    except (URLError, TimeoutError):
        raise RuntimeError("TikTok token hizmetine bağlanılamadı.") from None
    if not token:
        raise RuntimeError("TikTok erişim tokenı vermedi.")
    return token


def date_label(value):
    return re.sub(r"^(\d{4})(\d{2})(\d{2})$", r"\1-\2-\3", str(value or ""))[:10]


def date_span(first, last):
    if not first or not last:
        return None
    try:
        days = (date.fromisoformat(last) - date.fromisoformat(first)).days
        return days if days >= 0 else None
    except ValueError:
        return None


def request(url, token, params, body=None):
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = Request(f"{url}?{urlencode(params)}", data=json.dumps(body).encode() if body is not None else None, headers=headers)
    try:
        with urlopen(req, timeout=25) as response:
            payload = json.load(response)
    except HTTPError as error:
        try:
            detail = (json.load(error).get("error") or {})
        except (ValueError, OSError):
            detail = {}
        code = str(detail.get("code") or "")[:80]
        message = str(detail.get("message") or "")[:240]
        raise RuntimeError(f"Platform HTTP {error.code}: {code} {message}".strip()) from None
    except (URLError, TimeoutError):
        raise RuntimeError("Platforma bağlantı kurulamadı.") from None
    error = payload.get("error", {})
    if error and error.get("code") not in (None, "ok"):
        raise RuntimeError(f"Platform hata kodu: {error['code']}")
    return payload


def meta_pages(args, token):
    query = {"fields": META_FIELDS, "ad_reached_countries": json.dumps(args.countries), "ad_type": "ALL",
             "ad_active_status": "ALL", "limit": 100, "search_terms": args.query}
    cursor = None
    for _ in range(args.pages):
        payload = request("https://graph.facebook.com/v27.0/ads_archive", token, query)
        if not isinstance(payload.get("data"), list):
            raise RuntimeError("Meta geçerli bir sonuç listesi döndürmedi.")
        for row in payload["data"]:
            ident = str(row.get("id", ""))
            if not ident.isdigit():
                continue
            platforms = [p.upper() for p in row.get("publisher_platforms") or []]
            first, last = (date_label(row.get(field)) for field in ("ad_delivery_start_time", "ad_delivery_stop_time"))
            yield {"url": f"https://www.facebook.com/ads/library/?id={ident}", "brand": row.get("page_name"),
                   "platform": " / ".join(platforms) or "Meta", "kind": "Reklam",
                   "title": next(iter(row.get("ad_creative_bodies") or []), ""), "date": first, "days": date_span(first, last),
                   "reach": row.get("eu_total_reach"), "market": "AB toplam erişimi" if row.get("eu_total_reach") is not None else "",
                   "metricSource": "Meta Ad Library API"}
        paging = payload.get("paging") or {}
        if not paging.get("next"):
            return
        after = (paging.get("cursors") or {}).get("after")
        if not after or after == cursor:
            raise RuntimeError("Meta sayfalama verisi eksik.")
        cursor = query["after"] = after
    print("Sayfa sınırına ulaşıldı. Arama sonuçları kısmi olabilir.")


def tiktok_pages(args, token):
    last = date.today() - timedelta(days=1)
    period = {"min": (last - timedelta(days=179)).strftime("%Y%m%d"), "max": last.strftime("%Y%m%d")}
    query = {"search_term": args.query, "search_type": "fuzzy_phrase", "max_count": 10,
             "filters": {"ad_published_date_range": period, "country_code_list": args.countries}}
    for _ in range(args.pages):
        payload = request("https://open.tiktokapis.com/v2/research/adlib/ad/query/", token, {"fields": TIKTOK_FIELDS}, query)
        data = payload.get("data") or {}
        if not isinstance(data.get("ads"), list):
            raise RuntimeError("TikTok geçerli bir sonuç listesi döndürmedi.")
        for row in data["ads"]:
            ad = row.get("ad") or {}
            ident = str(ad.get("id", ""))
            if not ident.isdigit():
                continue
            reach = ad.get("reach") or {}
            if _ == 0 and not getattr(args, "_reach_sample_logged", False):
                print(f"TikTok erişim alanı örneği: {str(reach)[:240]}")
                args._reach_sample_logged = True
            label = str(reach.get("unique_users_seen") or reach.get("unique_user_seen") or "")
            match = re.fullmatch(r"(\d+(?:\.\d+)?)([KMB]?)", label.upper().strip())
            number = round(float(match[1]) * {"": 1, "K": 1000, "M": 1000000, "B": 1000000000}[match[2]]) if match else None
            first, last = (date_label(ad.get(field)) for field in ("first_shown_date", "last_shown_date"))
            videos = [item.get("url") for item in ad.get("videos") or [] if isinstance(item, dict)]
            yield {"url": f"https://library.tiktok.com/ads/detail/?ad_id={ident}", "brand": (row.get("advertiser") or {}).get("business_name"),
                   "platform": "TikTok", "kind": "Reklam", "date": first, "days": date_span(first, last),
                   "remoteVideo": next((link for link in videos if link), None),
                   "remoteImage": next(iter(ad.get("image_urls") or []), None),
                   "status": ad.get("status"), "paidBy": (row.get("advertiser") or {}).get("paid_for_by"),
                   "reach": number, "reachApproximate": bool(match and match[2]),
                   "metricSource": "TikTok Commercial Content API"}
        if data.get("has_more") not in (True, "true"):
            return
        next_id = data.get("search_id")
        if not next_id:
            raise RuntimeError("TikTok sayfalama kimliği eksik.")
        query["search_id"] = next_id
    print("Sayfa sınırına ulaşıldı. Arama sonuçları kısmi olabilir.")


def tiktok_details(row, token):
    ident = row["url"].rsplit("=", 1)[-1]
    payload = request("https://open.tiktokapis.com/v2/research/adlib/ad/detail/", token,
                      {"fields": TIKTOK_DETAIL_FIELDS}, {"ad_id": int(ident)})
    data = payload.get("data") or {}
    ad = data.get("ad") or {}
    if str(ad.get("id", "")) != ident:
        raise RuntimeError("TikTok reklam ayrıntısında kimlik eşleşmedi.")
    advertiser = data.get("advertiser") or {}
    targeting = (data.get("ad_group") or {}).get("targeting_info") or {}
    videos = ad.get("videos") or []
    reach = ad.get("reach") or {}
    label = str(reach.get("unique_users_seen") or reach.get("unique_user_seen") or "")
    match = re.fullmatch(r"(\d+(?:\.\d+)?)([KMB]?)", label.upper().strip())
    if match:
        row["reach"] = round(float(match[1]) * {"": 1, "K": 1000, "M": 1000000, "B": 1000000000}[match[2]])
        row["reachApproximate"] = bool(match[2])
    row.update({
        "title": ad.get("title") or row.get("title") or "",
        "brand": advertiser.get("business_name") or row.get("brand"),
        "paidBy": advertiser.get("paid_for_by") or advertiser.get("paid_by") or row.get("paidBy"),
        "status": ad.get("status") or row.get("status"),
        "objective": ad.get("advertising_objective"),
        "callToAction": ad.get("call_to_action"),
        "landingPage": ad.get("external_url"),
        "targeting": targeting,
        "market": ", ".join(targeting.get("country") or []),
        "remoteVideo": next((item.get("url") for item in videos if isinstance(item, dict) and item.get("url")), row.get("remoteVideo")),
        "remoteImage": next(iter(ad.get("image_urls") or []), row.get("remoteImage")),
    })
    return row


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", choices=["meta", "tiktok"])
    parser.add_argument("query")
    parser.add_argument("--countries", required=True, nargs="+")
    parser.add_argument("--pages", type=int, choices=range(1, 101), default=10, metavar="1-100")
    parser.add_argument("--detail-limit", type=int, choices=range(0, 101), default=30, metavar="0-100")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if not args.query.strip() or (args.source == "tiktok" and len(args.query) > 50):
        parser.error("Geçerli bir arama terimi gir.")
    args.countries = [country.upper() for country in args.countries]
    if any(not re.fullmatch(r"[A-Z]{2}", country) for country in args.countries):
        parser.error("İki harfli ülke kodlarını kullan.")
    key = {"meta": "META_AD_LIBRARY_TOKEN", "tiktok": "TIKTOK_AD_LIBRARY_TOKEN"}[args.source]
    token = os.environ.get(key)
    if not token and args.source == "tiktok":
        try:
            token = tiktok_token()
        except RuntimeError as error:
            parser.exit(1, f"{error} Mevcut arşiv korundu.\n")
    if not token:
        required = "TIKTOK_CLIENT_KEY ve TIKTOK_CLIENT_SECRET" if args.source == "tiktok" else key
        parser.exit(2, f"{required} ayarlanmamış. Mevcut arşiv korundu.\n")

    fetch = {"meta": meta_pages, "tiktok": tiktok_pages}[args.source]
    try:
        rows = {row["url"]: {**row, "observed": date.today().isoformat()} for row in fetch(args, token)}
    except RuntimeError as error:
        parser.exit(1, f"{error} Mevcut arşiv korundu.\n")
    print(f"{args.source}: {len(rows)} reklam, {sum(r['reach'] is not None for r in rows.values())} erişim ölçümü.")
    if not rows:
        return
    if args.source == "tiktok":
        detailed = 0
        for row in list(rows.values())[:args.detail_limit]:
            try:
                tiktok_details(row, token)
                detailed += 1
            except RuntimeError:
                continue
        print(f"TikTok reklam ayrıntısı: {detailed}/{min(len(rows), args.detail_limit)} kayıt.")
    output = args.output or ROOT / f"ads-{args.source}-api.json"
    previous = json.loads(output.read_text(encoding="utf-8")) if output.exists() else []
    by_url = {row["url"]: row for row in previous}
    for link, row in rows.items():
        if row["reach"] is not None or by_url.get(link, {}).get("reach") is None:
            by_url[link] = row
    with NamedTemporaryFile(dir=output.resolve().parent, delete=False, mode="w", encoding="utf-8") as handle:
        json.dump(list(by_url.values()), handle, ensure_ascii=False, indent=2)
    os.replace(handle.name, output)


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    main()

