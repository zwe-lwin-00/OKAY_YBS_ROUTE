import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import AxeBuilder from "@axe-core/playwright";

const token = randomUUID();
const direct = "/plan?from=p_lr4rhu&to=p_qy94ij&xfer=0";
const button = (page, name) => page.getByRole("button", { name, exact: true });
let root, server, browser, baseURL;

before(async () => {
  // The admin test must never open the working dataset for writing.
  root = await mkdtemp(join(tmpdir(), "ybs-browser-"));
  await mkdir(join(root, "api"));
  await copyFile("../api/routes.json", join(root, "api", "routes.json"));
  for (const file of await readdir("..")) {
    if (/^ybs_.*_data\.json$/.test(file)) await copyFile(join("..", file), join(root, file));
  }
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "0"], {
    env: { ...process.env, YBS_DATA_ROOT: root, YBS_WALK_ROUTER_URL: "", ADMIN_UI_ENABLED: "true", ADMIN_TOKEN: token, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Next.js startup timed out")), 30000);
    server.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("Next.js exited before startup"));
    });
    server.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      baseURL ??= text.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (baseURL && text.includes("Ready")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  browser = await chromium.launch({ channel: "chrome" });
});

after(async () => {
  await browser?.close();
  if (server && server.exitCode === null && !server.signalCode) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
  if (root) await rm(root, { recursive: true, force: true });
});

async function open(t) {
  const context = await browser.newContext({
    baseURL, viewport: { width: 375, height: 812 },
    geolocation: { latitude: 16.876, longitude: 96.28 }, permissions: ["geolocation"],
  });
  const errors = [];
  await context.addInitScript(() => {
    const original = navigator.geolocation.watchPosition.bind(navigator.geolocation);
    Object.defineProperty(navigator.geolocation, "watchPosition", {
      value: (...args) => {
        window.__watchCalls = (window.__watchCalls ?? 0) + 1;
        return original(...args);
      },
      configurable: true,
    });
  });
  context.setDefaultTimeout(10000);
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(`${page.url()} · ${error.message}`)));
  await context.route("https://*.tile.openstreetmap.org/**", (route) => route.abort());
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  return context.newPage();
}

async function choosePlan(page, index = 0) {
  await page.locator("button.snap-start").nth(index).click();
  await page.locator("article").waitFor();
}

test("ETA follows the selected alternative; invalid selections and GPS inputs fail explicitly", async () => {
  const query = "from=p_lr4rhu&to=p_1t6qoq1&limit=12&sort=fewer_walks";
  const { plans } = await (await fetch(`${baseURL}/api/plan?${query}`)).json();
  const last = plans[11];
  const eta = `${baseURL}/api/eta?${query}&planId=`;
  const result = await (await fetch(eta + encodeURIComponent(last.id))).json();
  assert.equal(result.plan_id, last.id);
  assert.equal(result.eta.estimated_minutes, last.estimated_minutes);
  assert.equal((await fetch(eta + "missing")).status, 404);
  const timing = await fetch(`${baseURL}/api/eta?stopId=p_lr4rhu`);
  assert.equal(timing.status, 503);
  assert.deepEqual(await timing.json(), {
    error: "Live transit timing is not configured",
    code: "TIMING_UNAVAILABLE",
  });
  assert.equal((await fetch(`${baseURL}/api/nearby?lng=96`)).status, 400);
  const response = await fetch(`${baseURL}/api/plan?to=p_qy94ij`, {
    method: "POST", body: JSON.stringify({ latitude: 91, longitude: 96 }),
  });
  assert.equal(response.status, 400);
});

test("public pages and APIs ship consistent browser security headers", async () => {
  for (const path of ["/", "/plan", "/offline", "/sw.js", "/api/routes"]) {
    const response = await fetch(`${baseURL}${path}`);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-security-policy"), /default-src 'self'/, path);
    assert.match(response.headers.get("content-security-policy"), /'nonce-[^']+' 'strict-dynamic'/, path);
    assert.doesNotMatch(response.headers.get("content-security-policy"), /script-src[^;]*unsafe-inline/, path);
    assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/, path);
    assert.match(response.headers.get("content-security-policy"), /openstreetmap\.org/, path);
    assert.equal(response.headers.get("x-frame-options"), "DENY", path);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", path);
    assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin", path);
    assert.equal(response.headers.get("strict-transport-security"), "max-age=63072000; includeSubDomains", path);
    assert.equal(response.headers.get("permissions-policy"), "camera=(), microphone=(), payment=(), geolocation=(self)", path);
    assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin", path);
  }
});

test("home trip planner can choose From and To on the map", async (t) => {
  const page = await open(t);
  await page.goto("/");

  const originTrigger = button(page, "Pick origin on map");
  await originTrigger.click();
  await page.getByText("Choose an origin stop on the map", { exact: true }).waitFor();
  await page.getByRole("searchbox", { name: "Find a stop on the map" }).fill("Kyi Su");
  await page.locator(".map-stop-results button").filter({ hasText: "Kyi Su" }).first().click();
  assert.equal(await page.getByLabel("From", { exact: true }).inputValue(), "Kyi Su");
  assert.equal(await originTrigger.evaluate((element) => document.activeElement === element), true);

  const destinationTrigger = button(page, "Pick destination on map");
  await destinationTrigger.click();
  await page.getByText("Choose a destination stop on the map", { exact: true }).waitFor();
  await page.getByRole("searchbox", { name: "Find a stop on the map" }).fill("Warso");
  await page.locator(".map-stop-results button").filter({ hasText: "Warso" }).first().click();
  assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "Warso");
  assert.equal(await destinationTrigger.evaluate((element) => document.activeElement === element), true);
});

test("primary pages pass WCAG 2.2 AA automated accessibility checks", async (t) => {
  const page = await open(t);
  for (const path of ["/", "/plan?from=p_lr4rhu&to=p_qy94ij&xfer=0", "/routes", "/stops?id=p_lr4rhu"]) {
    await page.goto(path);
    if (path.startsWith("/plan")) {
      await page.locator("button.snap-start").first().waitFor();
      assert.equal(await page.locator("article").count(), 0);
      if (path.startsWith("/plan?")) await choosePlan(page);
    }
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    assert.deepEqual(results.violations.map((violation) => ({
      id: violation.id, impact: violation.impact, nodes: violation.nodes.map((node) => node.target),
    })), [], path);
  }
  await page.goto("/routes/100");
  await button(page, "Report incorrect data").click();
  let dialogAudit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  assert.deepEqual(dialogAudit.violations.map((violation) => violation.id), [], "report dialog");
  await button(page, "Close").click();
  const routeAudit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  assert.deepEqual(routeAudit.violations.map((violation) => violation.id), [], "route detail");
  const road = page.locator(".route-sheet li p.text-ink-soft").first();
  await road.waitFor();
  const roadColors = await road.evaluate((element) => {
    const style = getComputedStyle(element);
    return { opacity: style.opacity, color: style.color };
  });
  assert.equal(roadColors.opacity, "1");
  assert.notEqual(roadColors.color, "rgba(0, 0, 0, 0)");
  await button(page, "Dark mode").click();
  await page.waitForTimeout(200);
  const nightAudit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  assert.deepEqual(nightAudit.violations.map((violation) => ({
    id: violation.id, nodes: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
  })), [], "route detail dark mode");
  await page.goto(direct);
  await choosePlan(page);
  assert.equal(await page.getByLabel("From", { exact: true }).isVisible(), true);
  assert.equal(await page.getByLabel("To", { exact: true }).isVisible(), true);
  await button(page, "Trip QR code").click();
  dialogAudit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  assert.deepEqual(dialogAudit.violations.map((violation) => violation.id), [], "QR dialog");
});

test("keyboard users can skip, select a stop and keep focus after trip selection", async (t) => {
  const page = await open(t);
  await page.goto("/");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Skip to main content");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "main-content");
  const from = page.getByLabel("From", { exact: true });
  await from.fill("Kyi Su");
  await page.locator('[role="option"]').first().waitFor();
  await from.press("ArrowDown");
  await from.press("Enter");
  assert.equal(await from.inputValue(), "Kyi Su");
  const to = page.getByLabel("To", { exact: true });
  await to.fill("Warso");
  await page.locator('[role="option"]').first().waitFor();
  await to.press("ArrowDown");
  await to.press("Enter");
  await page.getByRole("link", { name: /Find trips/ }).click();
  await page.locator("button.snap-start").first().waitFor();
  assert.equal(await page.locator("article").count(), 0);
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("Buses and journeys"));
  const selection = page.locator("button.snap-start").nth(1);
  const selectionId = await selection.getAttribute("data-plan-id");
  await selection.click();
  await page.waitForFunction((id) => document.querySelector(`button[data-plan-id="${id}"]`)
    === null, selectionId);
  await page.waitForFunction(() => document.activeElement?.textContent === "Your journey");
  assert.equal(await page.locator("button.snap-start").count(), 0);
  await button(page, "Back to route choices").click();
  assert.equal(await page.locator("button.snap-start").count(), 12);
});

test("security policy still permits planner maps, QR, fonts and offline worker", async (t) => {
  const page = await open(t);
  const violations = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  await page.goto(direct);
  await choosePlan(page);
  assert.ok(await page.locator("script[nonce]").count() > 0);
  await page.locator(".leaflet-container").waitFor();
  await button(page, "Trip QR code").click();
  await page.locator("dialog svg").waitFor();
  assert.deepEqual(violations, []);
  const worker = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register("/sw.js");
    return Boolean(registration);
  });
  assert.equal(worker, true);
});

test("users can report a route and admins can review it without exposing reports publicly", async (t) => {
  const page = await open(t);
  await page.goto("/routes/100");
  await button(page, "Report incorrect data").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Report incorrect data");
  await button(page, "Report incorrect data").click();
  await page.getByRole("dialog", { name: "Report incorrect data" }).waitFor();
  await page.getByLabel("What is incorrect?").selectOption("wrong_direction");
  await page.getByLabel("What should be checked?").fill("Inbound direction appears to stop at the wrong curb.");
  await button(page, "Send report").click();
  await page.getByText("Thank you. The route team can review this report.").waitFor();
  await button(page, "Close").click();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Report incorrect data");
  await page.goto("/stops?id=p_lr4rhu");
  await button(page, "Report incorrect data").click();
  await page.getByLabel("What is incorrect?").selectOption("wrong_location");
  await page.getByLabel("What should be checked?").fill("The pin is on the other side of the road.");
  await button(page, "Send report").click();
  await page.getByText("Thank you. The route team can review this report.").waitFor();
  await button(page, "Close").click();
  assert.equal((await fetch(`${baseURL}/api/admin/reports`)).status, 401);
  const headers = { "x-admin-token": token };
  const listing = await fetch(`${baseURL}/api/admin/reports`, { headers });
  assert.equal(listing.status, 200);
  const { reports } = await listing.json();
  const report = reports.find((item) => item.route_slug === "100" &&
    item.detail === "Inbound direction appears to stop at the wrong curb.");
  assert.ok(report);
  assert.equal(report.status, "open");
  assert.equal(Object.hasOwn(report, "ip"), false);
  const review = await fetch(`${baseURL}/api/admin/reports/${report.id}`, {
    method: "PATCH", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "reviewed" }),
  });
  assert.equal(review.status, 200);
  assert.equal((await review.json()).report.status, "reviewed");
  const resolve = await fetch(`${baseURL}/api/admin/reports/${report.id}`, {
    method: "PATCH", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "resolved" }),
  });
  assert.equal(resolve.status, 200);
  const archive = await fetch(`${baseURL}/api/admin/reports`, { method: "DELETE", headers });
  assert.equal(archive.status, 200);
  const archived = await archive.json();
  assert.equal(archived.archived, 1);
  assert.match(archived.archive_file, /^reports-archive-\d+\.json$/);
  const afterArchive = await (await fetch(`${baseURL}/api/admin/reports`, { headers })).json();
  assert.equal(afterArchive.reports.some((item) => item.id === report.id), false);
  assert.ok(reports.some((item) => item.stop_id === "p_lr4rhu"));
  const invalid = await fetch(`${baseURL}/api/reports`, {
    method: "POST", body: JSON.stringify({
      route_slug: "missing-route", category: "missing_route", detail: "This route is missing.",
    }),
  });
  assert.equal(invalid.status, 400);
  for (let index = 0; index < 2; index++) {
    const honeypot = await fetch(`${baseURL}/api/reports`, {
      method: "POST", body: JSON.stringify({
        route_slug: "100", category: "other", detail: "Automated spam guard check.", website: "filled",
      }),
    });
    assert.equal(honeypot.status, 400);
  }
  const limited = await fetch(`${baseURL}/api/reports`, {
    method: "POST", body: JSON.stringify({
      route_slug: "100", category: "other", detail: "Rate limit check request.",
    }),
  });
  assert.equal(limited.status, 429);
});

test("all transit APIs fail closed and recover when a catalog route file is missing", async () => {
  const file = join(root, "ybs_100_data.json");
  const missing = `${file}.missing`;
  const headers = { "x-admin-token": token };
  const reload = async () => {
    const response = await fetch(`${baseURL}/api/admin/reload`, { method: "POST", headers });
    assert.equal(response.status, 200);
  };
  await rename(file, missing);
  try {
    await reload();
    const requests = [
      `${baseURL}/api/routes`,
      `${baseURL}/api/routes/100`,
      `${baseURL}/api/plan?from=p_lr4rhu&to=p_qy94ij&xfer=0`,
      `${baseURL}/api/eta?from=p_lr4rhu&to=p_qy94ij`,
      `${baseURL}/api/stops/search?q=Kyi%20Su`,
      `${baseURL}/api/stops/by-id?id=p_lr4rhu`,
      `${baseURL}/api/stops/routes?id=p_lr4rhu`,
      `${baseURL}/api/nearby?lat=16.876&lng=96.28`,
      `${baseURL}/api/offline`,
    ];
    for (const url of requests) {
      const response = await fetch(url);
      assert.equal(response.status, 503, url);
      assert.equal(response.headers.get("cache-control"), "no-store", url);
      assert.equal(response.headers.get("retry-after"), "30", url);
      assert.deepEqual(await response.json(), {
        error: new URL(url).pathname === "/api/routes/100"
          ? "Route data temporarily unavailable"
          : "Transit route data is temporarily unavailable",
        code: "ROUTE_DATA_UNAVAILABLE",
      }, url);
    }
  } finally {
    await rename(missing, file);
    await reload();
  }
  const recovered = await fetch(`${baseURL}/api/plan?from=p_lr4rhu&to=p_qy94ij&xfer=0`);
  assert.equal(recovered.status, 200);
  assert.ok((await recovered.json()).plans.length);
});

test("missing and corrupted route files use distinct public status codes", async () => {
  const headers = { "x-admin-token": token };
  const unknown = await fetch(`${baseURL}/api/routes/not-a-route`);
  assert.equal(unknown.status, 404);
  const file = join(root, "ybs_100_data.json");
  const original = await readFile(file, "utf8");
  await writeFile(file, "{ invalid");
  try {
    const reload = await fetch(`${baseURL}/api/admin/reload`, { method: "POST", headers });
    assert.equal(reload.status, 200);
    const publicRoute = await fetch(`${baseURL}/api/routes/100`);
    assert.equal(publicRoute.status, 503);
    assert.deepEqual(await publicRoute.json(), {
      error: "Route data temporarily unavailable", code: "ROUTE_DATA_UNAVAILABLE",
    });
    const adminRoute = await fetch(`${baseURL}/api/admin/routes/100`, { headers });
    assert.equal(adminRoute.status, 503);
    assert.equal((await adminRoute.text()).includes(root), false);
  } finally {
    await writeFile(file, original);
    await fetch(`${baseURL}/api/admin/reload`, { method: "POST", headers });
  }
});

test("Myanmar search, responsive layout, direction filters and cross-tab favorites", async (t) => {
  const page = await open(t);
  const saved = await page.context().newPage();
  await saved.goto("/favorites");
  await page.goto("/");
  await button(page, "Dark mode").click();
  await button(page, "Larger text A+").click();
  await button(page, "မြန်").click();
  await page.reload();
  await page.locator("html.night.large-type[lang=my]").waitFor();
  for (const width of [1366, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  }
  await button(page, "EN").click();
  await page.locator("form[role=search] input").fill("YBS ၇၀");
  await button(page, "Search").click();
  await page.locator('main a[href="/routes/70"]').waitFor();
  await page.locator('main a[href="/routes/70_mini_bus"]').click();
  await button(page, "Save").click();
  await saved.locator('a[href="/routes/70_mini_bus"]').waitFor();
  await saved.getByRole("button", { name: /YBS 70|YBS 70/ }).filter({ hasText: "★" }).waitFor();
  await page.goto("/");
  await page.locator("form[role=search] input").fill("YBS 100");
  await button(page, "Search").click();
  await page.goto("/");
  const recentChip = page.getByRole("button", { name: "YBS 100", exact: true });
  await recentChip.waitFor();
  const contrast = await recentChip.evaluate((element) => {
    const style = getComputedStyle(element);
    const surface = style.backgroundColor;
    const color = style.color;
    return { surface, color };
  });
  assert.notEqual(contrast.color, contrast.surface);
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  assert.deepEqual(audit.violations.map((violation) => violation.id), []);
  await page.goto("/routes/100");
  for (const [name, count] of [["Outbound", 53], ["Inbound", 52]]) {
    await button(page, name).click();
    await page.waitForFunction((n) => document.querySelectorAll(".leaflet-marker-icon").length === n, count);
    assert.equal(await page.locator(".route-sheet li").count(), count);
  }
});

test("shared trip, QR, preference changes and a superseded selection", async (t) => {
  const page = await open(t);
  await page.goto(direct);
  await page.locator("button.snap-start").nth(1).click();
  await page.waitForURL(/134/);
  await button(page, "Trip QR code").click();
  await page.locator("dialog svg").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Trip QR code");
  await page.reload();
  await page.locator('article a[href="/routes/134"]').waitFor();
  await page.getByText("Trip options", { exact: true }).click();
  await button(page, "1").click();
  assert.equal(new URL(page.url()).searchParams.has("plan"), false);
  await page.goto(`${direct}&plan=missing`);
  await page.getByText(/shared trip is no longer/).waitFor();
  await page.goto("/plan?to=missing");
  await page.getByText(/stop is no longer/).waitFor();
});

test("home search shows bus alternatives and ordered stops for the selected ride", async (t) => {
  const page = await open(t);
  await page.goto("/");
  await page.getByLabel("From", { exact: true }).fill("Kyi Su");
  await page.locator(".stop-options button").first().click();
  assert.equal(await page.getByLabel("From", { exact: true }).inputValue(), "Kyi Su");
  await page.getByLabel("To", { exact: true }).fill("Warso");
  await page.locator(".stop-options button").first().click();
  assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "Warso");
  const link = page.getByRole("link", { name: /Find trips/ });
  await link.waitFor();
  assert.match(await link.getAttribute("href"), /from=/);
  const result = page.waitForResponse("**/api/plan?*");
  await link.click();
  const data = await (await result).json();
  await page.getByText("Buses and journeys", { exact: false }).waitFor();
  const selected = data.plans[0];
  const rides = selected.legs.filter((leg) => leg.type === "ride");
  assert.ok(rides.length);
  assert.equal(await page.locator("article").count(), 0);
  assert.equal(await page.locator("button.snap-start").count(), data.plans.length);
  assert.equal(await page.getByRole("button", { name: /Show all .* journeys|Show fewer journeys/ }).count(), 0);
  await choosePlan(page);
  assert.equal(await page.locator("article details").count(), rides.length);
  await page.locator("article details").first().click();
  for (let i = 0; i < rides.length; i++) {
    const names = await page.locator("article details").nth(i).locator("ol > li > span.font-semibold").allTextContents();
    assert.deepEqual(names, rides[i].stops.map((stop) => stop.stop_name_en));
  }
  await button(page, "မြန်").click();
  const myanmarNames = await page.locator("article details").first().locator("ol > li > span.font-semibold").allTextContents();
  assert.deepEqual(myanmarNames, rides[0].stops.map((stop) => stop.stop_name_mm || stop.stop_name_en));
  await button(page, "EN").click();
  if (data.plans.length > 3) {
    await button(page, "Back to route choices").click();
    assert.equal(await page.locator("button.snap-start").count(), data.plans.length);
    await page.locator("button.snap-start").last().click();
    await page.locator("article").waitFor();
    const lastRides = data.plans.at(-1).legs.filter((leg) => leg.type === "ride");
    assert.equal(await page.locator("article details").count(), lastRides.length);
    await button(page, "Back to route choices").click();
  }
  await choosePlan(page);
  for (const width of [320, 375, 768, 1024, 1366]) {
    await page.setViewportSize({ width, height: 812 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  }
  await page.locator(".leaflet-container").waitFor();
  assert.ok(await page.locator(".trip-stop-name").count() > 0);
  assert.equal(await page.evaluate(() => window.__watchCalls ?? 0), 0);
  const mapBeforeDetails = await page.evaluate(() => {
    const map = document.querySelector(".leaflet-container");
    const firstDetail = document.querySelector("article details");
    return Boolean(map && firstDetail && map.getBoundingClientRect().top < firstDetail.getBoundingClientRect().top);
  });
  assert.equal(mapBeforeDetails, true);
  await button(page, "All bus stops").click();
  await page.getByLabel("Find a stop on the map").fill("Kyi Su");
  const namedStop = page.locator(".map-stop-results .map-stop-result", { hasText: "Kyi Su" }).first();
  await namedStop.waitFor();
  assert.ok(await namedStop.locator("em").textContent());
  assert.equal(await namedStop.evaluate((element) => element.tagName), "A");
  await button(page, "Selected route stops").click();
});

test("origin and destination can be selected from the all-stops map", async (t) => {
  const page = await open(t);
  await page.goto("/plan");
  await button(page, "Pick origin on map").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Pick origin on map");
  await button(page, "Pick origin on map").click();
  await page.locator(".trip-stop-cluster").first().waitFor();
  await page.getByLabel("Find a stop on the map").fill("Kyi Su");
  await page.locator(".map-stop-results button", { hasText: "Kyi Su" }).first().click();
  await page.waitForFunction(() => document.querySelector('input[placeholder="Search stop (EN / မြန်မာ)"]')?.value === "Kyi Su");
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Pick origin on map");
  await button(page, "Pick destination on map").click();
  await page.getByLabel("Find a stop on the map").fill("Warso");
  await page.locator(".map-stop-results button", { hasText: "Warso" }).first().click();
  await page.waitForFunction(() => document.querySelector('input[placeholder="Destination stop"]')?.value === "Warso");
  await button(page, "Find trips").click();
  await page.locator("button.snap-start").first().waitFor();
});

test("home GPS retains the selected destination and starts location lookup", async (t) => {
  const page = await open(t);
  await page.goto("/");
  await page.getByLabel("To", { exact: true }).fill("Warso");
  await page.locator(".stop-options button").first().click();
  await page.getByRole("link", { name: /Start from current location/ }).click();
  await button(page, "Refresh location").waitFor();
  assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "Warso");
  assert.doesNotMatch(page.url(), /16\.876|96\.28/);
  await button(page, "Find trips").click();
  await choosePlan(page);
  await page.locator("article details").first().click();
  await page.locator("article details ol li").first().waitFor();
});

test("home explains matching endpoints and permits selecting a different destination", async (t) => {
  const page = await open(t);
  await page.goto("/");
  for (const label of ["From", "To"]) {
    await page.getByLabel(label, { exact: true }).fill("Kyi Su");
    await page.locator(".stop-options button").first().click();
  }
  await page.getByText("Choose two different stops.", { exact: true }).waitFor();
  assert.ok(await button(page, "Find trips →").isDisabled());
  await page.getByLabel("To", { exact: true }).fill("Warso");
  await page.locator(".stop-options button").first().click();
  await button(page, "Swap").click();
  assert.equal(await page.getByLabel("From", { exact: true }).inputValue(), "Warso");
  assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "Kyi Su");
  await page.getByRole("link", { name: /Find trips/ }).waitFor();
});

test("denied home GPS keeps the chosen destination for manual planning", async (t) => {
  const page = await open(t);
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_, fail) => fail({ code: 1 });
  });
  await page.goto("/");
  await page.getByLabel("To", { exact: true }).fill("Warso");
  await page.locator(".stop-options button").first().click();
  await page.getByRole("link", { name: /Start from current location/ }).click();
  await page.getByRole("alert").getByText(/Location permission denied/).waitFor();
  assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "Warso");
  await page.getByLabel("From", { exact: true }).fill("Kyi Su");
  await page.locator(".stop-options button").first().click();
  await button(page, "Find trips").click();
  await choosePlan(page);
});

test("a late home GPS callback cannot change the page after navigation", async (t) => {
  const page = await open(t);
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (success) => { window.completeTestPosition = success; };
  });
  await page.goto("/plan?gps=1&to=p_qy94ij");
  await button(page, "Getting your location…").waitFor();
  await page.locator('.mobile-nav a[href="/stops"]').click();
  await page.waitForURL("**/stops");
  await page.evaluate(() => window.completeTestPosition({ coords: { latitude: 16.876, longitude: 96.28, accuracy: 10 } }));
  await page.waitForLoadState("networkidle");
  assert.equal(new URL(page.url()).pathname, "/stops");
});

test("trip map fits the selected route after it is revealed and changed", async (t) => {
  const page = await open(t);
  await page.goto(direct);
  await choosePlan(page);
  assert.equal(await page.evaluate(() => window.__watchCalls ?? 0), 0);
  await button(page, "Follow my location").click();
  assert.equal(await page.evaluate(() => window.__watchCalls ?? 0), 1);
  await button(page, "Stop following").click();
  await page.locator(".leaflet-container").waitFor();
  async function checkBounds() {
    await page.waitForFunction(() => {
      const map = document.querySelector(".leaflet-container");
      const markers = [...document.querySelectorAll(".trip-stop-dot, .trip-user-location")];
      if (!map || markers.length < 2) return false;
      const rect = map.getBoundingClientRect();
      const positions = markers.map((marker) => marker.getBoundingClientRect());
      const xs = positions.map((p) => p.left + p.width / 2);
      const ys = positions.map((p) => p.top + p.height / 2);
      const spread = Math.max(
        (Math.max(...xs) - Math.min(...xs)) / rect.width,
        (Math.max(...ys) - Math.min(...ys)) / rect.height,
      );
      return rect.width > 0 && rect.height > 0 && spread > 0.1 && markers.every((marker) => {
        const p = marker.getBoundingClientRect();
        const x = p.left + p.width / 2, y = p.top + p.height / 2;
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      });
    });
  }
  await checkBounds();
  await page.getByRole("heading", { name: "Trip planner", level: 1 }).waitFor();
  await button(page, "Back to route choices").click();
  await page.locator("button.snap-start").nth(1).click();
  await page.locator('article a[href="/routes/134"]').waitFor();
  await checkBounds();
  const updated = page.waitForResponse("**/api/plan?*");
  await button(page, "Find trips").click();
  await updated;
  await choosePlan(page);
  await page.locator(".leaflet-container").waitFor();
  await checkBounds();
});

test("no-results guidance leaves options editable to find a transfer", async (t) => {
  const page = await open(t);
  await page.goto("/plan?from=maw%20taw%20yin%4017.1082%2C96.0742&to=than%20din%20zay%4016.9634%2C96.0622&xfer=0&walk=300");
  await page.getByText("No trips found with these settings.").waitFor();
  await page.getByText("Trip options", { exact: true }).click();
  await button(page, "1").click();
  await button(page, "Find trips").click();
  await choosePlan(page);
  assert.deepEqual(await page.locator('article a[href^="/routes/"]').allTextContents(), ["Line 41", "Line 143"]);
  await page.getByText("Straight-line estimate · no footpath data", { exact: true }).first().waitFor();
});

test("choosing a recent trip reopens the editor after results", async (t) => {
  const page = await open(t);
  await page.goto(direct);
  await choosePlan(page);
  await button(page, "Find trips").click();
  await choosePlan(page);
  await page.goto("/plan");
  const recent = page.locator(".surface-quiet").filter({ hasText: "Recent trips" });
  await recent.getByRole("button").first().click();
  await page.getByLabel("From", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "Warso");
});

test("GPS requests keep location out of URLs, caches, sharing and saved trips", async (t) => {
  const page = await open(t);
  await page.goto("/nearby");
  const nearby = page.waitForResponse("**/api/nearby?*");
  await button(page, "Nearby stops").click();
  await page.locator("main article").first().waitFor();
  await page.goto("/plan?to=p_qy94ij&xfer=0");
  await button(page, "Use my current location").click();
  await button(page, "Refresh location").waitFor();
  const trip = page.waitForResponse("**/api/plan?*");
  await button(page, "Find trips").click();
  await choosePlan(page);
  for (const response of await Promise.all([nearby, trip])) {
    assert.equal(response.status(), 200);
    assert.equal(response.request().method(), "POST");
    assert.deepEqual(response.request().postDataJSON(), { latitude: 16.876, longitude: 96.28 });
    assert.doesNotMatch(response.url(), /16\.876|96\.28/);
    assert.match(response.headers()["cache-control"], /no-store/);
  }
  assert.equal(await page.evaluate(() => localStorage.getItem("ybs-finder-recent-trips-v1")), null);
  assert.equal(await page.getByRole("button", { name: /Share trip|Trip QR/ }).count(), 0);
  await button(page, "Choose a stop instead").click();
  await page.getByLabel("From", { exact: true }).waitFor();
});

test("denied GPS and changing language leave manual selection usable", async (t) => {
  const page = await open(t);
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_, fail) => fail({ code: 1 });
  });
  await page.goto("/plan");
  await button(page, "Use my current location").click();
  await page.getByRole("alert").getByText(/Location permission denied/).waitFor();
  await page.getByLabel("From", { exact: true }).fill("Kyi Su");
  await page.locator(".stop-options button").first().click();
  await page.goto("/stops?id=p_lr4rhu");
  await page.locator('main a[href="/routes/100"]').waitFor();
  await page.locator("main input").fill("Warso");
  await page.locator(".stop-options button").first().click();
  await button(page, "မြန်").click();
  await page.locator("html[lang=my]").waitFor();
  assert.equal(await page.locator("main input").inputValue(), "Warso");
});

test("nearby failures are announced and successful counts are live", async (t) => {
  const page = await open(t);
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_, fail) => fail({ code: 1 });
  });
  await page.goto("/nearby");
  await button(page, "Nearby stops").click();
  await page.getByRole("alert").getByText(/Location permission denied/).waitFor();
  await page.unrouteAll({ behavior: "wait" });
  await page.goto("/nearby");
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (success) =>
      success({ coords: { latitude: 16.876, longitude: 96.28, accuracy: 10 } });
  });
  await button(page, "Nearby stops").click();
  const live = page.locator('[aria-live="polite"][aria-label="Nearby stops"]');
  await live.waitFor();
  assert.ok(await live.locator("article").count() > 0);
});

test("a late planner response cannot change another page's address", async (t) => {
  const page = await open(t);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/plan?*", async (route) => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  const pending = page.waitForRequest("**/api/plan?*");
  await page.goto(direct);
  await pending;
  await page.locator('.mobile-nav a[href="/stops"]').click();
  await page.waitForURL("**/stops");
  await page.locator("main input").waitFor();
  release();
  await page.waitForLoadState("networkidle");
  assert.equal(new URL(page.url()).pathname, "/stops");
});

test("typing supersedes an unresolved stop link", async (t) => {
    const page = await open(t);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/stops/by-id?*", async (route) => {
      await gate;
      await route.continue();
    });
    const pending = page.waitForRequest("**/api/stops/by-id?*");
    await page.goto("/stops?id=p_lr4rhu");
    await pending;
    await page.locator("main input").fill("Warso");
    const finished = page.waitForResponse("**/api/stops/by-id?*");
    release();
    await finished;
    await page.locator(".stop-options button").first().waitFor();
    assert.equal(await page.locator("main input").inputValue(), "Warso");
  });

test("malformed saved items do not break favorites or trip planning", async (t) => {
    const page = await open(t);
    await page.addInitScript(() => {
      const broken = { id: "bad", name_en: "Bad stop", name_mm: {} };
      localStorage.setItem("ybs-finder-fav-stops-v1", JSON.stringify([broken]));
      localStorage.setItem("ybs-finder-recent-trips-v1", JSON.stringify([{ from: broken, to: broken }]));
    });
    await page.goto("/favorites");
    await button(page, "မြန်").click();
    await page.locator("html[lang=my]").waitFor();
    assert.equal((await page.context().cookies()).find((cookie) => cookie.name === "ybs-finder-locale")?.value, "mm");
    await page.goto(direct);
    await page.locator('html[lang=my]').waitFor();
    await page.locator("button.snap-start").first().waitFor();
});

test("storage unavailable: the home screen works and a failed save is visible", async (t) => {
  const page = await open(t);
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Storage denied", "SecurityError"); },
  }));
  await page.goto("/");
  await button(page, "မြန်").click();
  await page.locator("html[lang=my]").waitFor();
  await button(page, "EN").click();
  await page.locator("html[lang=en]").waitFor();
  await page.goto("/routes/70");
  await button(page, "Save").click();
  await page.getByText("Could not save on this device.").waitFor();
  assert.equal(await button(page, "Saved").count(), 0);
});

test("cold offline startup, transfer, nearby and private GPS planning without API calls", async (t) => {
  const page = await open(t);
  await page.goto("/offline");
  await button(page, "Download routes").click();
  await page.getByText(/routes · Saved/).waitFor();
  const firstKeys = await page.evaluate(async () => {
    const pointer = await caches.match("/offline-active-cache", { cacheName: "ybs-offline-pointer" });
    const cache = await caches.open(pointer ? await pointer.text() : "ybs-offline-v1");
    return (await cache.keys()).map((request) => request.url);
  });
  assert.ok(firstKeys.some((url) => url.endsWith("/offline-assets.json")));
  const firstActive = await page.evaluate(async () => {
    const pointer = await caches.match("/offline-active-cache", { cacheName: "ybs-offline-pointer" });
    return pointer.text();
  });
  await page.evaluate(() => {
    const original = Cache.prototype.put;
    Cache.prototype.put = function (request, response) {
      if (new Request(request).url.endsWith("/api/offline")) {
        return Promise.reject(new DOMException("Injected quota failure", "QuotaExceededError"));
      }
      return original.call(this, request, response);
    };
  });
  await page.locator("main summary").first().click();
  await button(page, "Update routes").click();
  await page.getByText(/Could not load offline data/).waitFor();
  const failedActive = await page.evaluate(async () => {
    const pointer = await caches.match("/offline-active-cache", { cacheName: "ybs-offline-pointer" });
    return pointer.text();
  });
  assert.equal(failedActive, firstActive);
  await page.reload();
  await page.getByText(/routes · Saved/).waitFor();
  await page.evaluate(async () => {
    const pointer = await caches.match("/offline-active-cache", { cacheName: "ybs-offline-pointer" });
    const cache = await caches.open(await pointer.text());
    await cache.put("/_next/static/obsolete/chunk.js", new Response("obsolete"));
  });
  await page.locator("main summary").first().click();
  await button(page, "Update routes").click();
  await page.waitForFunction(() => {
    const button = document.querySelector("main details button");
    return button && !button.disabled;
  });
  const afterKeys = await page.evaluate(async () => {
    const pointer = await caches.match("/offline-active-cache", { cacheName: "ybs-offline-pointer" });
    const cache = await caches.open(await pointer.text());
    return (await cache.keys()).map((request) => request.url);
  });
  assert.equal(afterKeys.some((url) => url.endsWith("/_next/static/obsolete/chunk.js")), false);
  const context = page.context();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.clearBrowserCache");
  await context.setOffline(true);
  const requests = [];
  page.on("request", (req) => { if (req.url().includes("/api/")) requests.push(req.url()); });
  await page.goto("/");
  await page.getByLabel("From", { exact: true }).fill("Kyi Su");
  await page.locator(".stop-options button").first().click();
  await page.getByLabel("To", { exact: true }).fill("Warso");
  await page.locator(".stop-options button").first().click();
  await page.getByRole("link", { name: /Find trips/ }).click();
  await choosePlan(page);
  await page.locator("article details").first().click();
  await page.locator("article details ol li").first().waitFor();
  await page.goto("/");
  await page.getByLabel("To", { exact: true }).fill("Warso");
  await page.locator(".stop-options button").first().click();
  await page.getByRole("link", { name: /Start from current location/ }).click();
  await button(page, "Refresh location").waitFor();
  assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "Warso");
  await button(page, "Find trips").click();
  await choosePlan(page);
  await page.locator("article details").first().click();
  await page.locator("article details ol li").first().waitFor();
  await page.goto("/plan?from=maw%20taw%20yin%4017.1082%2C96.0742&to=than%20din%20zay%4016.9634%2C96.0622&xfer=1&walk=300");
  await choosePlan(page);
  assert.deepEqual(await page.locator('article a[href^="/routes/"]').allTextContents(), ["Line 41", "Line 143"]);
  assert.equal(await page.locator("article details").count(), 2);
  for (const detail of await page.locator("article details").all()) {
    await detail.click();
    assert.ok(await detail.locator("ol li").count() > 1);
  }
  await page.goto("/plan?to=p_qy94ij&xfer=0");
  await button(page, "Use my current location").click();
  await button(page, "Refresh location").waitFor();
  await button(page, "Find trips").click();
  await choosePlan(page);
  assert.match(await page.locator("article").innerText(), /146 m/);
  assert.equal(new URL(page.url()).search, "");
  assert.equal(await page.getByRole("button", { name: /Share trip|Trip QR/ }).count(), 0);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("16.876")), false);
  await page.goto("/nearby");
  await button(page, "Nearby stops").click();
  await page.locator("main article").first().waitFor();
  assert.deepEqual(requests, []);
});

test("admin save updates the public index and offline copy without accepting a stale edit", async (t) => {
  const page = await open(t);
  const headers = { "x-admin-token": token };
  const url = `${baseURL}/api/admin/routes/100`;
  const original = await fetch(url, { headers });
  const { data } = await original.json();
  await page.goto("/offline");
  await button(page, "Download routes").click();
  await page.getByText(/routes · Saved/).waitFor();
  await page.goto("/admin");
  await page.getByLabel("Admin token").fill(token);
  await button(page, "Unlock").click();
  await page.locator("aside button").filter({ hasText: /^100/ }).first().click();
  await page.getByText(/Data reports · \d+/).click();
  await page.getByLabel("Filter reports").selectOption("all");
  await page.getByText("Data reports", { exact: false }).first().waitFor();
  await page.getByLabel("Latitude", { exact: true }).fill("91");
  await page.getByText(/Stop #1 latitude/).waitFor();
  assert.ok(await button(page, "Review changes").isDisabled());
  await page.getByLabel("Latitude", { exact: true }).fill(String(data.stops[0].latitude));
  await page.getByLabel("English name").fill("Test Terminal");
  await button(page, "Review changes").click();
  await button(page, "Save to disk").click();
  await page.getByText("Saved · 100", { exact: true }).waitFor();
  const stale = await fetch(url, {
    method: "PUT", headers: { ...headers, "If-Match": original.headers.get("etag") }, body: JSON.stringify(data),
  });
  assert.equal(stale.status, 412);
  const missingEtag = await fetch(url, {
    method: "PUT", headers, body: JSON.stringify(data),
  });
  assert.equal(missingEtag.status, 428);
  const wildcard = await fetch(url, {
    method: "PUT", headers: { ...headers, "If-Match": "*" }, body: JSON.stringify(data),
  });
  assert.equal(wildcard.status, 428);
  const onDisk = JSON.parse(await readFile(join(root, "ybs_100_data.json"), "utf8"));
  assert.equal(onDisk.stops[0].stop_name_en, "Test Terminal");
  const publicResult = await (await fetch(`${baseURL}/api/stops/search?q=Test%20Terminal`)).json();
  assert.equal(publicResult.stops[0].name_en, "Test Terminal");
  await page.goto("/offline");
  await page.getByText(/routes · Saved/).waitFor();
  await page.locator("main summary").first().click();
  await button(page, "Update routes").click();
  await page.waitForFunction(() => !document.querySelector("main details button").disabled);
  await page.context().setOffline(true);
  await page.goto("/routes/100");
  await page.locator(".route-sheet").getByText("Test Terminal", { exact: true }).waitFor();
  assert.equal(await button(page, "Report incorrect data").count(), 0);
  await page.locator("main summary").first().click();
  await button(page, "Update routes").click();
  await page.getByText(/Could not load offline data/).waitFor();
  await page.reload();
  await page.locator(".route-sheet").getByText("Test Terminal", { exact: true }).waitFor();
});
