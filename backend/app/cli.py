"""Signal Watcher CLI — export data from the running backend."""

import argparse
import csv
import io
import json
import sys
from datetime import UTC, datetime, timedelta

import httpx

BASE_URL = "http://127.0.0.1:8000"
_NOT_RUNNING_MSG = (
    "Error: Signal Watcher backend is not running. Start it with: make dev"
)


def _get(path: str, params: dict | None = None) -> dict | list:
    try:
        resp = httpx.get(f"{BASE_URL}{path}", params=params, timeout=30)
    except httpx.ConnectError:
        print(_NOT_RUNNING_MSG, file=sys.stderr)
        sys.exit(1)
    resp.raise_for_status()
    return resp.json()


def _post(path: str, body: dict) -> dict:
    try:
        resp = httpx.post(f"{BASE_URL}{path}", json=body, timeout=30)
    except httpx.ConnectError:
        print(_NOT_RUNNING_MSG, file=sys.stderr)
        sys.exit(1)
    if resp.status_code == 400:
        detail = resp.json().get("detail", "Bad request")
        print(f"Error: {detail}", file=sys.stderr)
        sys.exit(1)
    resp.raise_for_status()
    return resp.json()


def _write_output(content: str, out: str | None, label: str) -> None:
    if out:
        with open(out, "w", encoding="utf-8") as f:
            f.write(content)
        print(f"Wrote {label} to {out}", file=sys.stderr)
    else:
        sys.stdout.write(content)


def _stories_to_md(stories: list[dict]) -> str:
    parts: list[str] = []
    for s in stories:
        lines = ["---"]
        lines.append(f"id: {s['id']}")
        lines.append(f"confidence: {s['confidence']}")
        lines.append(f"source_count: {s['source_count']}")
        lines.append(f"trust_score: {round(s.get('trust_score', 0.0), 4)}")
        lines.append(f"first_seen_at: {s['first_seen_at']}")
        lines.append(f"updated_at: {s['updated_at']}")
        tags = s.get("tags", [])
        if tags:
            lines.append("tags:")
            for t in tags:
                lines.append(f"  - {t}")
        lines.append("---")
        lines.append("")
        lines.append(f"## {s['headline']}")
        lines.append("")
        parts.append("\n".join(lines))
    return "\n".join(parts)


def _stories_to_csv(stories: list[dict]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "id", "headline", "confidence", "source_count",
        "trust_score", "first_seen_at", "updated_at", "tags",
    ])
    for s in stories:
        writer.writerow([
            s["id"],
            s["headline"],
            s["confidence"],
            s["source_count"],
            round(s.get("trust_score", 0.0), 4),
            s["first_seen_at"],
            s["updated_at"],
            "|".join(s.get("tags", [])),
        ])
    return buf.getvalue()


def _heatmap_to_csv(data: dict) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["source", "hour", "count"])
    for source in sorted(data.get("sources", [])):
        hourly: dict[int, int] = data.get("data", {}).get(source, {})
        for hour in range(24):
            count = hourly.get(hour, 0)
            writer.writerow([source, hour, count])
    return buf.getvalue()


def _entities_to_csv(nodes: list[dict]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "label", "type", "story_count"])
    for node in nodes:
        writer.writerow([
            node.get("id", ""),
            node.get("label", ""),
            node.get("type", ""),
            node.get("story_count", 0),
        ])
    return buf.getvalue()


def _cmd_stories(args: argparse.Namespace) -> None:
    since = (datetime.now(UTC) - timedelta(hours=args.hours)).isoformat()
    params: dict = {"since": since, "limit": 200, "page": 1}
    if args.confidence:
        params["confidence"] = args.confidence
    if args.watchlist_id:
        params["watchlist_id"] = args.watchlist_id

    all_stories: list[dict] = []
    page = 1
    while True:
        params["page"] = page
        data = _get("/api/stories", params)
        assert isinstance(data, dict)
        batch = data.get("stories", [])
        all_stories.extend(batch)
        if len(all_stories) >= data.get("total", 0) or not batch:
            break
        page += 1

    fmt = args.format
    if fmt == "json":
        content = json.dumps(all_stories, indent=2)
    elif fmt == "md":
        content = _stories_to_md(all_stories)
    else:
        content = _stories_to_csv(all_stories)

    _write_output(content, args.out, f"{len(all_stories)} stories")


def _cmd_heatmap(args: argparse.Namespace) -> None:
    data = _get("/api/intel/activity-heatmap", {"days": args.days})
    assert isinstance(data, dict)

    fmt = args.format
    if fmt == "json":
        content = json.dumps(data, indent=2)
    else:
        content = _heatmap_to_csv(data)

    _write_output(content, args.out, "heatmap data")


def _cmd_entities(args: argparse.Namespace) -> None:
    data = _get("/api/intel/entity-graph", {"min_cooccur": args.min_stories, "max_nodes": 500})
    assert isinstance(data, dict)
    nodes = data.get("nodes", [])

    fmt = args.format
    if fmt == "json":
        content = json.dumps(nodes, indent=2)
    else:
        content = _entities_to_csv(nodes)

    _write_output(content, args.out, f"{len(nodes)} entities")


def _cmd_sitrep(args: argparse.Namespace) -> None:
    body: dict = {"days": args.days}
    if args.watchlist_id:
        body["watchlist_id"] = args.watchlist_id

    data = _post("/api/intel/sitrep", body)
    content = json.dumps(data, indent=2)
    _write_output(content, args.out, "sitrep")


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="signal-watcher",
        description="Signal Watcher CLI — export data from the running backend.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    export_parser = subparsers.add_parser("export", help="Export data")
    export_sub = export_parser.add_subparsers(dest="export_type", required=True)

    # stories
    stories_p = export_sub.add_parser("stories", help="Export stories")
    stories_p.add_argument("--hours", type=int, default=24, metavar="N",
                           help="Hours back to include (default 24)")
    stories_p.add_argument("--confidence",
                           choices=["unconfirmed", "multiple", "widely_reported"],
                           help="Filter by confidence level")
    stories_p.add_argument("--watchlist-id", type=int, dest="watchlist_id",
                           help="Filter by watchlist ID")
    stories_p.add_argument("--format", choices=["json", "md", "csv"], default="json",
                           help="Output format (default json)")
    stories_p.add_argument("--out", metavar="FILE",
                           help="Write output to FILE instead of stdout")

    # heatmap
    heatmap_p = export_sub.add_parser("heatmap", help="Export activity heatmap")
    heatmap_p.add_argument("--days", type=int, default=7, metavar="N",
                           help="Days back (default 7)")
    heatmap_p.add_argument("--format", choices=["json", "csv"], default="json",
                           help="Output format (default json)")
    heatmap_p.add_argument("--out", metavar="FILE",
                           help="Write output to FILE instead of stdout")

    # entities
    entities_p = export_sub.add_parser("entities", help="Export entities")
    entities_p.add_argument("--min-stories", type=int, default=1, dest="min_stories",
                            metavar="N",
                            help="Minimum story co-occurrence (default 1)")
    entities_p.add_argument("--format", choices=["json", "csv"], default="json",
                            help="Output format (default json)")
    entities_p.add_argument("--out", metavar="FILE",
                            help="Write output to FILE instead of stdout")

    # sitrep
    sitrep_p = export_sub.add_parser("sitrep",
                                     help="Generate sitrep (AI mode required)")
    sitrep_p.add_argument("--days", type=int, default=7, metavar="N",
                          help="Days back (default 7)")
    sitrep_p.add_argument("--watchlist-id", type=int, dest="watchlist_id",
                          help="Filter by watchlist ID")
    sitrep_p.add_argument("--out", metavar="FILE",
                          help="Write output to FILE instead of stdout")

    args = parser.parse_args()

    if args.export_type == "stories":
        _cmd_stories(args)
    elif args.export_type == "heatmap":
        _cmd_heatmap(args)
    elif args.export_type == "entities":
        _cmd_entities(args)
    elif args.export_type == "sitrep":
        _cmd_sitrep(args)


if __name__ == "__main__":
    main()
