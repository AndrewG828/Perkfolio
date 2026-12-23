---
name: verify-perkfolio
description: "Prove a Perkfolio change works by running tests, types, lint and build, then driving the built site in a real browser. Use after changing pages, lounge search or directions, maps, the wallet, cards or points."
---

# Verify Perkfolio

Run every command from the root of a checkout of `AndrewG828/Perkfolio` unless a step says otherwise.

## 1. Check

```bash
npm ci
npm test
npx next typegen
npx tsc --noEmit -p .
npm run lint
npm run build
```

The tests take about two minutes.

## 2. Run without accounts or a database

`.env.local` from `vercel env pull` points at the production database (`SETUP.md`). Blank the variables so verification never touches it:

```bash
AUTH_SECRET= AUTH_GOOGLE_ID= AUTH_GOOGLE_SECRET= DATABASE_URL= POSTGRES_URL= npm run start
curl http://localhost:3000/api/me
```

`/api/me` must answer `{"enabled":false,"sync":false,"user":null}`. Stop if it does not.

## 3. Drive it in a browser

With the server running, save this as `drive-ui.mjs` in a temporary directory outside the repo:

```js
import { chromium } from "playwright";
const [, , query = "SFO, gate B22"] = process.argv;
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto("http://localhost:3000/lounges", { waitUntil: "load" });
const box = page.getByPlaceholder("Airport and terminal, like JFK T4");
await box.fill(query);
await box.press("Enter");
await page.waitForURL(/\/lounges\/[A-Z]{3}/);
await page.waitForTimeout(8000);
await page.screenshot({ path: "airport.png" });
console.log(JSON.stringify({ url: page.url(), errors }));
await browser.close();
```

```bash
npm i playwright
npx playwright install --with-deps chromium
node drive-ui.mjs "SFO, gate B22"
```

Open `airport.png` and look: closest lounges with walk times on the left, the route from your gate on the 3D map, and an empty `errors` list. Use the airport, gate and cards your change affects, not just the example. For layout or touch changes add a 390×844 viewport with `hasTouch`; for wallet changes, pick cards through the UI first.

Headless Chrome draws the map with software WebGL, so this says nothing about frame rate on a phone.

## Not covered

Google sign-in and cloud sync need real credentials and a non-production database (`SETUP.md`); say they were not verified. Never point a test at production.

## Report

Say what ran and what it showed, and what was not run.

## Keep both copies the same

This skill has two identical copies. When you change one, make the same change in the other:

- Claude Code: `.claude/skills/verify-perkfolio/SKILL.md` in `AndrewG828/Perkfolio`
- Perplexity: `verify-perkfolio` at https://www.perplexity.ai/computer/skills
