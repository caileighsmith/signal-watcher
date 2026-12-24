import { test } from "@playwright/test";
import path from "path";

const PAGES = [
  { name: "live-feed", path: "/" },
  { name: "search", path: "/search" },
  { name: "watchlist", path: "/watchlist" },
  { name: "chat", path: "/chat" },
  { name: "digest", path: "/digest" },
  { name: "sources", path: "/sources" },
  { name: "settings", path: "/settings" },
  { name: "intel-graph", path: "/intel/graph" },
  { name: "intel-timeline", path: "/intel/timeline" },
  { name: "intel-heatmap", path: "/intel/heatmap" },
  { name: "intel-sitrep", path: "/intel/sitrep" },
];

for (const page_ of PAGES) {
  test(`screenshot: ${page_.name}`, async ({ page }) => {
    await page.goto(page_.path, { waitUntil: "networkidle" });
    await page.screenshot({
      path: path.join(__dirname, "screenshots", `${page_.name}.png`),
      fullPage: true,
    });
  });
}
