// Records the product walkthrough against a dev server started with NEXT_PUBLIC_USE_MOCK=true.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const OUT = process.env.OUT_DIR ?? "/tmp/necro-video";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

const warm = await browser.newPage();
for (const p of ["/", "/workbench"]) await warm.goto(BASE + p, { waitUntil: "networkidle" });
await warm.close();

const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: OUT, size: { width: 1280, height: 720 } } });
const page = await ctx.newPage();
const t0 = Date.now();
const now = () => (Date.now() - t0) / 1000;
const marks = {};
const mark = (k) => { marks[k] = now(); };
const sleep = (s) => page.waitForTimeout(s * 1000);
const smoothScroll = (y) => page.evaluate((top) => window.scrollTo({ top, behavior: "smooth" }), y);

await page.goto(BASE + "/", { waitUntil: "networkidle" });
mark("hero");
await sleep(11);

mark("how");
await smoothScroll(700);
await sleep(8);
await smoothScroll(1500);
await sleep(7);
await smoothScroll(2300);
await sleep(5);
await smoothScroll(0);
await sleep(2);

mark("open");
await page.getByRole("link", { name: "Open workbench" }).first().click();
await page.waitForURL(/workbench/);
await page.getByRole("dialog").waitFor();
await sleep(6);

mark("run");
await page.getByRole("radio", { name: "1994 Mainframe Ledger Dump" }).click();
await page.getByText("api_resurrector: completed").waitFor({ timeout: 30000 });
await sleep(12);
mark("results");
await page.mouse.move(700, 400);
await sleep(8);

mark("drawer");
await page.getByRole("list", { name: "Entities" }).getByRole("button").first().click();
await page.getByRole("dialog").waitFor();
await sleep(10);
await page.keyboard.press("Escape");
await sleep(2);

mark("code");
await page.getByRole("heading", { name: /generated/i }).scrollIntoViewIfNeeded();
await sleep(10);
await smoothScroll(0);
await sleep(2);

mark("xray");
await page.goto(BASE + "/workbench/", { waitUntil: "networkidle" });
await page.getByRole("radio", { name: "Faded Dot-Matrix Manifest" }).click();
await page.getByText("api_resurrector: completed").waitFor({ timeout: 30000 });
await sleep(3);
await page.getByRole("button", { name: "Vision X-Ray" }).click();
await sleep(12);
await page.locator("section[aria-label='Vision X-Ray'] ul li").first().click().catch(() => {});
await sleep(8);

mark("end");
await page.goto(BASE + "/", { waitUntil: "networkidle" });
await smoothScroll(2900);
await sleep(9);
mark("done");

const video = page.video();
await ctx.close();
const path = await video.path();
writeFileSync(`${OUT}/marks.json`, JSON.stringify({ marks, video: path }, null, 2));
await browser.close();
console.log(JSON.stringify({ marks, path }));
