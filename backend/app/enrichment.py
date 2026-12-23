"""External entity enrichment: Wikipedia + DuckDuckGo."""
import logging

import httpx

log = logging.getLogger(__name__)

_WIKI_SUMMARY = "https://en.wikipedia.org/api/rest_v1/page/summary/{title}"
_WIKI_SEARCH = "https://en.wikipedia.org/w/api.php"
_DDG_API = "https://api.duckduckgo.com/"


async def _wiki_summary_by_title(client: httpx.AsyncClient, title: str) -> dict:
    r = await client.get(_WIKI_SUMMARY.format(title=title.replace(" ", "_")))
    if r.status_code == 200:
        d = r.json()
        return {
            "title": d.get("title", ""),
            "summary": d.get("extract", ""),
            "image": (d.get("thumbnail") or {}).get("source", ""),
            "url": ((d.get("content_urls") or {}).get("desktop") or {}).get("page", ""),
        }
    return {}


async def fetch_wikipedia(name: str, contact_email: str = "") -> dict:
    ua = f"SignalWatcher/1.0 (contact: {contact_email or 'anonymous'})"
    headers = {"User-Agent": ua}
    try:
        async with httpx.AsyncClient(timeout=10, headers=headers, follow_redirects=True) as client:
            result = await _wiki_summary_by_title(client, name)
            if result.get("summary"):
                return result

            # fallback: search for the right page
            r = await client.get(_WIKI_SEARCH, params={
                "action": "query",
                "list": "search",
                "srsearch": name,
                "format": "json",
                "srlimit": 1,
            })
            if r.status_code == 200:
                hits = r.json().get("query", {}).get("search", [])
                if hits:
                    result = await _wiki_summary_by_title(client, hits[0]["title"])
                    if result.get("summary"):
                        return result
    except Exception as exc:
        log.warning("wikipedia fetch failed for '%s': %s", name, exc)
    return {"title": name, "summary": "", "image": "", "url": ""}


async def fetch_ddg(name: str) -> dict:
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
            r = await client.get(_DDG_API, params={
                "q": name,
                "format": "json",
                "no_html": "1",
                "skip_disambig": "1",
            })
            if r.status_code == 200:
                d = r.json()
                return {
                    "abstract": d.get("AbstractText", ""),
                    "image": d.get("Image", ""),
                    "source_url": d.get("AbstractURL", ""),
                }
    except Exception as exc:
        log.warning("ddg fetch failed for '%s': %s", name, exc)
    return {"abstract": "", "image": "", "source_url": ""}
