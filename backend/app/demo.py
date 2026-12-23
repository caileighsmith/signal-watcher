"""
Demo mode: fixture items fed through the pipeline so the UI works without live internet.
Active when DEMO_MODE=1.  Also enables POST /api/demo/inject for injecting custom items.
"""

import asyncio
import logging

from .models import RawItem
from .pipeline import Pipeline

log = logging.getLogger(__name__)

FIXTURE_ITEMS: list[RawItem] = [
    # Fed rate cluster (3 sources → "widely reported") — titles intentionally similar
    RawItem(
        source="rss_news",
        source_name="BBC World",
        title="Federal Reserve raises interest rates by 25 basis points amid inflation",
        text=(
            "The Federal Reserve raised its benchmark interest rate by 25 basis points "
            "on Wednesday, citing persistent inflation pressures. The FOMC voted 10-0 "
            "in favour of the rate hike, bringing the federal funds rate to a new target range."
        ),
        url="https://example.com/demo/fed-rate-1",
        author="Economics Desk",
        published_at="2026-12-17T10:00:00+00:00",
    ),
    RawItem(
        source="rss_news",
        source_name="The Guardian",
        title="Federal Reserve raises interest rates 25 basis points decision economic policy",
        text=(
            "The US Federal Reserve increased interest rates for the third consecutive meeting, "
            "as policymakers continue their battle against inflation."
        ),
        url="https://example.com/demo/fed-rate-2",
        author="Guardian Finance",
        published_at="2026-12-17T11:00:00+00:00",
    ),
    RawItem(
        source="rss_news",
        source_name="Al Jazeera",
        title="Federal Reserve raises interest rates by 25 basis points global market reaction",
        text=(
            "Wall Street dipped after the Federal Reserve raised interest rates, "
            "as investors assessed the impact of tighter monetary policy on economic growth."
        ),
        url="https://example.com/demo/fed-rate-3",
        author="AJ Business",
        published_at="2026-12-17T12:00:00+00:00",
    ),
    # Election (1 source → "unconfirmed")
    RawItem(
        source="rss_news",
        source_name="NPR News",
        title="Congress certifies election results after final electoral college count",
        text=(
            "Congress has certified the presidential election results following the final "
            "electoral college count. The certification marks the formal conclusion of the "
            "2026 election cycle."
        ),
        url="https://example.com/demo/election-1",
        author="NPR Politics",
        published_at="2026-12-17T09:00:00+00:00",
    ),
    # AI regulation cluster (2 sources → "multiple") — titles intentionally similar
    RawItem(
        source="rss_news",
        source_name="BBC World",
        title="European Union adopts landmark AI regulation framework under new AI Act",
        text=(
            "The EU has officially adopted the AI Act, the world's first comprehensive "
            "legal framework for artificial intelligence. The regulation introduces tiered "
            "requirements based on AI risk level."
        ),
        url="https://example.com/demo/ai-reg-1",
        author="Tech Policy Desk",
        published_at="2026-12-17T08:00:00+00:00",
    ),
    RawItem(
        source="rss_news",
        source_name="The Guardian",
        title="European Union adopts landmark AI regulation framework under new AI Act details",
        text=(
            "Experts and industry groups are reacting to the EU AI Act coming into force, "
            "with some praising the AI regulation as a model for AI governance globally."
        ),
        url="https://example.com/demo/ai-reg-2",
        author="Guardian Tech",
        published_at="2026-12-17T09:30:00+00:00",
    ),
]


async def run_demo(pipeline: Pipeline) -> None:
    """Inject all fixture items through the pipeline with brief delays."""
    log.info("Demo mode: injecting %d fixture items", len(FIXTURE_ITEMS))
    for item in FIXTURE_ITEMS:
        await pipeline.ingest(item)
        await asyncio.sleep(0.1)
    log.info("Demo mode: fixture injection complete")
