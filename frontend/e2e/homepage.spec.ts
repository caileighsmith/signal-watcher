import { test, expect } from "@playwright/test";
import path from "path";

test("homepage loads with key content and no JS errors", async ({ page }) => {
  const jsErrors: string[] = [];

  // Collect JS errors — ignore expected API failures (backend may not be running)
  page.on("pageerror", (err) => {
    jsErrors.push(err.message);
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      // Ignore fetch/network errors from the backend being unavailable
      const isApiNoise =
        text.includes("Failed to fetch") ||
        text.includes("NetworkError") ||
        text.includes("ERR_CONNECTION_REFUSED") ||
        text.includes("404") ||
        text.includes("502");
      if (!isApiNoise) {
        jsErrors.push(`console.error: ${text}`);
      }
    }
  });

  await page.goto("/", { waitUntil: "networkidle" });

  // Nav brand — must be in the nav element specifically
  await expect(page.locator("nav").getByText("Signal Watcher")).toBeVisible();

  const nav = page.locator("nav").first();

  // Primary nav links (always visible — Settings/Admin are in the "More" dropdown)
  for (const label of ["Feed", "Search", "Watchlist", "Intel", "Digest"]) {
    await expect(nav.getByRole("link", { name: label })).toBeVisible();
  }

  // AI toggle is in the header (sibling of nav), not inside nav itself
  await expect(page.getByRole("button", { name: /^AI (on|off)$/ })).toBeVisible();

  // Screenshot
  const screenshotPath = path.join(__dirname, "screenshots", "homepage.png");
  await page.screenshot({ path: screenshotPath, fullPage: true });

  // Fail on any real JS errors
  expect(jsErrors, `JS errors found:\n${jsErrors.join("\n")}`).toHaveLength(0);
});
