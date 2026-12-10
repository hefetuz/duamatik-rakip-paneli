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
TIKTOK_FIELDS = "ad.id,ad.first_shown_date,ad.last_shown_date,ad.status,ad.status_statement,ad.reach,ad.videos,ad.image_urls,advertiser.business_id,advertiser.business_name,advertiser.paid_for_by"
TIKTOK_DETAIL_FIELDS = "ad.id,ad.title,ad.external_url,ad.download_url,ad.call_to_action,ad.advertising_objective,ad.first_shown_date,ad.last_shown_date,ad.status,ad.status_statement,ad.reach,ad.videos,ad.image_urls,advertiser.business_id,advertiser.business_name,advertiser.paid_for_by,advertiser.country_code,advertiser.profile_url,advertiser.follower_count,ad_group.targeting_info,ad.subject"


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


def parse_reach(reach):
    if not isinstance(reach, dict):
        return None, None, False
    raw = reach.get("unique_users_seen") or reach.get("unique_user_seen")
    label = str(raw).strip() if raw is not None else ""
    if not label:
        return None, None, False
    exact = re.fullmatch(r"(\d+(?:\.\d+)?)([KMB]?)", label.upper())
    if exact:
        scale = {"": 1, "K": 1000, "M": 1000000, "B": 1000000000}[exact[2]]
        return round(float(exact[1]) * scale), label, bool(exact[2])
    return None, label, True


def tiktok_pages(args, token):
    last = date.today() - timedelta(days=1)
    period = {"min": (last - timedelta(days=364)).strftime("%Y%m%d"), "max": last.strftime("%Y%m%d")}
    query = {"search_term": args.query, "search_type": "exact_phrase" if args.exact else "fuzzy_phrase",
             "max_count": 10, "filters": {"ad_published_date_range": period, "country_code_list": args.countries}}
    for page in range(args.pages):
        try:
            payload = request("https://open.tiktokapis.com/v2/research/adlib/ad/query/", token, {"fields": TIKTOK_FIELDS}, query)
        except RuntimeError as error:
            if "invalid_field" not in str(error) and "invalid_params" not in str(error):
                raise
            basic_fields = "ad.id,ad.first_shown_date,ad.last_shown_date,ad.status,ad.reach,ad.videos,ad.image_urls,advertiser.business_name,advertiser.paid_for_by"
            payload = request("https://open.tiktokapis.com/v2/research/adlib/ad/query/", token, {"fields": basic_fields}, query)
        data = payload.get("data") or {}
        if not isinstance(data.get("ads"), list):
            raise RuntimeError("TikTok geçerli bir sonuç listesi döndürmedi.")
        for item in data["ads"]:
            ad = item.get("ad") or {}
            ident = str(ad.get("id", ""))
            if not ident.isdigit():
                continue
            reach_data = ad.get("reach") or {}
            if page == 0 and not getattr(args, "_reach_sample_logged", False):
                print(f"TikTok erişim alanı örneği: {str(reach_data)[:240]}")
                args._reach_sample_logged = True
            number, label, approximate = parse_reach(reach_data)
            first, last_shown = (date_label(ad.get(field)) for field in ("first_shown_date", "last_shown_date"))
            advertiser = item.get("advertiser") or {}
            video_urls = [v.get("url") for v in ad.get("videos") or [] if isinstance(v, dict) and v.get("url")]
            image_urls = [v for v in ad.get("image_urls") or [] if isinstance(v, str)]
            business_name = str(advertiser.get("business_name") or "").strip()
            paid_by = advertiser.get("paid_for_by") or advertiser.get("paid_by")
            yield {
                "url": f"https://library.tiktok.com/ads/detail/?ad_id={ident}",
                "adId": ident, "brand": business_name or paid_by or "Bilinmeyen reklamveren",
                "advertiserBusinessId": str(advertiser.get("business_id") or ""),
                "platform": "TikTok", "kind": "Reklam", "searchQueries": [args.query],
                "date": first, "firstShown": first, "lastShown": last_shown,
                "days": date_span(first, last_shown), "status": ad.get("status"),
                "statusStatement": ad.get("status_statement"),
                "videoUrls": video_urls, "imageUrls": image_urls,
                "remoteVideo": next(iter(video_urls), None),
                "remoteImage": next(iter(image_urls), None),
                "paidBy": paid_by, "reach": number, "reachLabel": label,
                "reachApproximate": approximate,
                "reachByCountry": reach_data.get("unique_users_seen_by_country") if isinstance(reach_data, dict) else None,
                "metricSource": "TikTok Commercial Content API",
                "metricSourceUrl": "https://developers.tiktok.com/docs/en/commercial-content-api-query-ads",
                "market": ", ".join(args.countries),
            }
        if data.get("has_more") not in (True, "true"):
            return
        next_id = data.get("search_id")
        if not next_id:
            raise RuntimeError("TikTok sayfalama kimliği eksik.")
        query["search_id"] = next_id
    print("Sayfa sınırına ulaşıldı. Arama sonuçları kısmi olabilir.")


def tiktok_details(row, token):
    ident = row["adId"]
    try:
        payload = request("https://open.tiktokapis.com/v2/research/adlib/ad/detail/", token,
                          {"fields": TIKTOK_DETAIL_FIELDS}, {"ad_id": int(ident)})
    except RuntimeError as error:
        if "invalid_field" not in str(error) and "invalid_params" not in str(error):
            raise
        basic_fields = "ad.id,ad.title,ad.external_url,ad.call_to_action,ad.advertising_objective,ad.reach,ad.videos,ad.image_urls,advertiser.business_name,advertiser.paid_for_by,ad_group.targeting_info"
        payload = request("https://open.tiktokapis.com/v2/research/adlib/ad/detail/", token,
                          {"fields": basic_fields}, {"ad_id": int(ident)})
    data = payload.get("data") or {}
    ad = data.get("ad") or {}
    if str(ad.get("id", "")) != ident:
        raise RuntimeError("TikTok reklam ayrıntısında kimlik eşleşmedi.")
    advertiser = data.get("advertiser") or {}
    account = advertiser.get("tiktok_account") or {}
    targeting = (data.get("ad_group") or {}).get("targeting_info") or {}
    reach_data = ad.get("reach") or {}
    number, label, approximate = parse_reach(reach_data)
    if label:
        row.update({"reach": number, "reachLabel": label, "reachApproximate": approximate})
    videos = [v.get("url") for v in ad.get("videos") or [] if isinstance(v, dict) and v.get("url")]
    images = [v for v in ad.get("image_urls") or [] if isinstance(v, str)]
    brand = str(advertiser.get("business_name") or "").strip()
    if brand:
        row["brand"] = brand
    row.update({
        "advertiserBusinessId": str(advertiser.get("business_id") or row.get("advertiserBusinessId") or ""),
        "advertiserCountry": advertiser.get("country_code"),
        "advertiserProfile": account.get("profile_url") or advertiser.get("profile_url"),
        "advertiserFollowers": account.get("follower_count") or advertiser.get("follower_count"),
        "paidBy": advertiser.get("paid_for_by") or advertiser.get("paid_by") or row.get("paidBy"),
        "title": ad.get("title") or row.get("title") or "",
        "status": ad.get("status") or row.get("status"),
        "statusStatement": ad.get("status_statement") or row.get("statusStatement"),
        "objective": ad.get("advertising_objective"),
        "callToAction": ad.get("call_to_action"),
        "landingPage": ad.get("external_url"),
        "downloadUrl": ad.get("download_url"),
        "subject": ad.get("subject"),
        "targeting": targeting,
        "targetedUsers": targeting.get("number_of_users_targeted"),
        "market": ", ".join(targeting.get("country") or []) or row.get("market"),
        "reachByCountry": reach_data.get("unique_users_seen_by_country") or row.get("reachByCountry"),
        "reachBreakdowns": reach_data.get("unique_users_seen_breakdowns"),
        "videoUrls": videos or row.get("videoUrls") or [],
        "imageUrls": images or row.get("imageUrls") or [],
        "remoteVideo": next(iter(videos), row.get("remoteVideo")),
        "remoteImage": next(iter(images), row.get("remoteImage")),
    })
    return row


OFFICIAL_DOMAINS = {
    "Lumiira": ("lumiira.fr",),
    "Tap To Pray": ("taptopray.com",),
    "Yappy": ("yappybracelets.com",),
    "ZOX": ("zox.co",),
    "Free Luma": ("freelumabracelets.com",),
}


def unrelated_brand_result(row):
    queries = row.get("searchQueries") or []
    for name, domains in OFFICIAL_DOMAINS.items():
        if name not in queries:
            continue
        brand = str(row.get("brand") or "").casefold().strip()
        landing = str(row.get("landingPage") or "").casefold()
        if brand == name.casefold() or any(domain in landing for domain in domains):
            continue
        return True
    return False


def verified_nfc_faith_bracelet(row):
    text = " ".join(str(row.get(key) or "") for key in ("title", "landingPage", "subject")).casefold()
    bracelet = re.search(r"bracelet|wristband|bileklik|armband|bangle", text)
    faith = re.search(r"prayer|bible|verse|scripture|quran|coran|dua|ayet|namaz", text)
    tap = re.search(r"\bnfc\b|\btap\b|scan|phone|telefon|dokundur|interactive", text)
    return bool(bracelet and faith and tap)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", choices=["meta", "tiktok"])
    parser.add_argument("query")
    parser.add_argument("--countries", required=True, nargs="+")
    parser.add_argument("--pages", type=int, choices=range(1, 101), default=10, metavar="1-100")
    parser.add_argument("--detail-limit", type=int, choices=range(0, 101), default=30, metavar="0-100")
    parser.add_argument("--exact", action="store_true", help="Tam ifade eşleşmesiyle ara")
    parser.add_argument("--batch-queries", default="", help="Bir kez token alarak | ile ayrılmış terimleri sorgula")
    parser.add_argument("--enrich-existing", type=int, default=0, help="Mevcut reklamların eksik ayrıntılarını tamamla")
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
    queries = [term.strip() for term in (args.batch_queries.split("|") if args.batch_queries else [args.query]) if term.strip()]
    rows = {}
    failed = []
    for term in queries:
        args.query = term
        args._reach_sample_logged = False
        try:
            for row in fetch(args, token):
                if args.batch_queries and unrelated_brand_result(row):
                    continue
                row["observed"] = date.today().isoformat()
                old = rows.get(row["url"])
                if old:
                    row["searchQueries"] = list(dict.fromkeys(old.get("searchQueries", []) + row.get("searchQueries", [])))
                rows[row["url"]] = {**(old or {}), **row}
        except RuntimeError as error:
            failed.append(f"{term}: {error}")
            continue
        print(f"{term}: {sum(term in r.get('searchQueries', []) for r in rows.values())} reklam.")
    if failed:
        print("Başarısız sorgular: " + " | ".join(failed))
    if not rows and failed:
        parser.exit(1, "Hiçbir TikTok sorgusu tamamlanamadı; mevcut arşiv korundu.\n")
    print(f"{args.source}: {len(rows)} reklam, {sum(r.get('reach') is not None or bool(r.get('reachLabel')) for r in rows.values())} erişim aralığı veya değeri.")
    if not rows and not args.enrich_existing:
        return
    if args.source == "tiktok":
        detailed = 0
        for row in list(rows.values())[:args.detail_limit]:
            try:
                tiktok_details(row, token)
                detailed += 1
            except RuntimeError as error:
                print(f"Ayrıntı alınamadı {row.get('adId')}: {error}")
        print(f"TikTok reklam ayrıntısı: {detailed}/{min(len(rows), args.detail_limit)} kayıt.")
        rows = {link: {**row, "scope": "nfc-faith-bracelet"} for link, row in rows.items() if verified_nfc_faith_bracelet(row)}
        print(f"NFC ayet/dua bilekliği doğrulanan reklam: {len(rows)}.")
    output = args.output or ROOT / f"ads-{args.source}-api.json"
    previous = json.loads(output.read_text(encoding="utf-8")) if output.exists() else []
    previous = [row for row in previous if not unrelated_brand_result(row)]
    if args.source == "tiktok" and args.enrich_existing:
        enriched = 0
        for prior in previous:
            if enriched >= args.enrich_existing:
                break
            if prior.get("reachLabel") or prior.get("reach") is not None:
                continue
            ident = re.search(r"ad_id=(\d+)", str(prior.get("url") or ""))
            if not ident:
                continue
            prior["adId"] = ident.group(1)
            try:
                tiktok_details(prior, token)
                enriched += 1
            except RuntimeError as error:
                print(f"Eski reklam ayrıntısı alınamadı {ident.group(1)}: {error}")
        print(f"Mevcut reklamlardan {enriched} kayıt zenginleştirildi.")
    by_url = {row["url"]: row for row in previous}
    for link, row in rows.items():
        prior = by_url.get(link) or {}
        queries = list(dict.fromkeys((prior.get("searchQueries") or []) + row.get("searchQueries", [])))
        merged = {**prior, **{key: value for key, value in row.items() if value not in (None, "", [], {})}}
        merged["searchQueries"] = queries
        if row.get("reach") is None and prior.get("reach") is not None:
            merged["reach"] = prior["reach"]
            merged["reachLabel"] = prior.get("reachLabel")
        by_url[link] = merged
    with NamedTemporaryFile(dir=output.resolve().parent, delete=False, mode="w", encoding="utf-8") as handle:
        json.dump(list(by_url.values()), handle, ensure_ascii=False, indent=2)
    os.replace(handle.name, output)


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    main()

