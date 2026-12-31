@AGENTS.md

# Perkfolio

Airport lounge finder first, card benefits second: say where you are at an airport and see the closest lounges and the
way to any of them on a 3D map, marked with the ones your cards get you into; then Points & Miles (transfers, award
sweet spots, program guides), a tracker for credits, points, certificates and card applications, card comparison and
ranking, and travel tools.
Live at https://perkfolio-app.vercel.app (Vercel project `perkfolio`, deploys `main`).
Repo: https://github.com/AndrewG828/Perkfolio. First-time machine setup: **SETUP.md**.

Stack: Next.js 16 (App Router, `cacheComponents`, `proxy.ts`), React 19, TypeScript, Tailwind CSS v4, lucide-react,
Auth.js v5 (`next-auth@5.0.0-beta.32`, pinned exact) with Google, Neon Postgres via `@neondatabase/serverless` (HTTP).

## Commands

```bash
npm run dev            # http://localhost:3000
npm test               # unit tests (tests/*.test.ts)
npx tsc --noEmit -p .  # types (run `npx next typegen` first if PageProps/LayoutProps are missing)
npm run lint
npm run build          # run all four before pushing
npm run db:migrate     # apply DB migrations by hand (reads DATABASE_URL from .env.local)
npm run points:import -- --a <dir> --b <dir>   # regenerate src/shared/data/points from research (Data pipelines)
npm run maps:fetch -- <raw-dir> [CODE …]              # raw map data: Overture Maps (OpenStreetMap and more)
npm run maps:build -- <raw-dir> [CODE …] [--replace]  # → public/airport-maps/ and airport-scenes/<CODE>.json
npm run airports:build # airport list from OurAirports → public/data/airports.json
vercel logs --project perkfolio --json   # prod logs; Hobby keeps only ~30 minutes
```

## Commits and pull requests

Andrew is the only contributor: commit as `Andrew <123743491+AndrewG828@users.noreply.github.com>`, author and committer,
and leave `Co-Authored-By`, session and "Generated with" lines out of commits and pull requests. A Claude Code cloud
session starts out with Claude's name and signing key, so set `user.name`, `user.email` and `commit.gpgsign false` in this
repo before its first commit. The monthly data check follows this too.

## Layout: where code goes

```
src/app/        Routes only: page.tsx / layout.tsx / route.ts. Keep them thin; import from the folders below.
src/frontend/   Runs in the browser.
  components/     Shared UI: site-header/-footer (menus in site-nav.ts), photo-frame, source-links, card-art, ...
  features/       A page's views: lounges (+ map3d/), points, cards, compare, best-card, calculator, next-card, tracker,
                  tools (+ catalog.ts), start, import, move
  state/          Client stores: wallet-store, account, compare-store, strategy-prefs, point-values, airports
  lib/            Browser helpers (the .ics builder)
src/backend/    Server only. Modules start with `import "server-only"` (a client import is a build error), except
                db/migrate.ts + db/migrations.ts (also loaded by the CLI script) and http/errors.ts (plain class).
  auth/           Auth.js config (index.ts), server actions (actions.ts), currentUserId() (current-user.ts)
  db/             client.ts (db() = Neon client after migrations), migrations.ts (schema), migrate.ts (runner)
  repositories/   SQL and nothing else: users.ts (users + accounts), wallets.ts
  services/       Business rules: identity.ts (sign-in → user), wallet.ts (validation + versioned save)
  http/           handler.ts (withUser wrapper), security.ts (origin/JSON/size/rate checks), errors.ts (HttpError)
  log.ts          JSON log lines; tag() hashes user ids
src/shared/     Pure code used by both sides. No React, no server APIs.
  data/           cards/, lounges, networks, airport-geo, airport-nav, calculator-rates, card-images
    points/         Points & Miles, made by points:import (by hand: types, program-names, card-partners, index)
    strategy/       Issuer application rules, points expiration, cards the rules name that we don't list, program list
    travel/         Baggage, entry rules, hotel earning, lounge guest rules and check-in, regions, card-term checks,
                    seed status
  lib/            wallet, wallet-schema, wallet-merge; periods, credit-status, limits, dates, format; lounge-access,
                  lounge-check-in, place-search (+ place-words), airport-query, wayfinding, measured-route, airport-map,
                  walkable, map-geometry, gate-refs, osm-airport; points, point-value; eligibility, next-card,
                  welcome-offer, trackers; geo, airports, hotel-points, guest-cost, card-terms, start-flows, search and
                  travel-format helpers
src/proxy.ts    Rewrites the old domain (credit-card-hacking.vercel.app) to /move.
scripts/        db-migrate, overture (maps:fetch), build-airport-maps (+ terminal-buildings, airport-scene, map-fixes),
                build-airports, import-points-research. tests/  node:test, run with tsx.
public/         cards/<id>.webp, airport-maps/ and airport-scenes/<CODE>.json, data/airports.json, photos/ (each one
                credited)
```

Rules of thumb: a client component may import `frontend/` and `shared/`, plus `"use server"` actions from
`backend/auth/actions.ts`, but never other backend modules. Backend may import `shared/`. `shared/` imports
neither. Use the `@/` alias (`@/backend/...`, `@/shared/...`).

## Pages

| Route | Views in `frontend/features/` | URL state |
| --- | --- | --- |
| `/` | (page) | lounges first (search, big airports), then one row into Points & Miles, tracker, tools |
| `/lounges`, `/lounges/[code]` | `lounges/` | `?from=<place>&to=<lounge>`, `?guests=2`, `?card=` |
| `/cards`, `/cards/[id]`, `/compare` | `cards/`, `compare/` | `?category=&issuer=`, `?cards=a,b,c` |
| `/best-card`, `/calculator`, `/next-card` | `best-card/`, `calculator/`, `next-card/` | `?category=dining`, `?credits=half`, `?type=business\|all` |
| `/tracker` | `tracker/` | `?tab=credits\|points\|certificates\|redemptions\|applications` |
| `/points`, `/points/…` (sweet-spots, transfers, programs/[id], airlines, booking-rules) | `points/` | `?region=` |
| `/tools`, `/tools/…` (distance, baggage, entry-requirements, hotel-points) | `tools/` | `?route=JFK-LHR-SIN` |
| `/start` | `start/` | `?flow=trip&from=JFK&to=HND&cabin=business` |
| `/about` | (page) | `#methodology`, `#points-data`, `#maps`, `#photos`, `#disclaimer` |
| `/move`, `/import` | `move/`, `import/` | old-domain wallet handoff; unlinked, noindex |

Menus are data in `frontend/components/site-nav.ts` (`NAV` header groups, `TOP_LINKS`, `FOOTER_COLUMNS`); a new page
goes there or on a list page that is (`tests/navigation.test.ts`). A group opens on click, mouse hover and the keyboard
(ArrowDown opens it and focuses the first link, arrows move, Escape closes and refocuses the button). Groups sit
inline from `lg` (1024px), in the menu button below; check 1024px with sign-in enabled when adding one.

## Backend

**Request flow:** `app/api/*/route.ts` → `withUser(scope, op, options, fn)` → service → repository → Neon.

**API**

| Route | Method | Does |
| --- | --- | --- |
| `/api/me` | GET | `{ enabled, sync, user }`: whether accounts are configured, and who's signed in (no DB) |
| `/api/wallet` | GET | `{ data, version }` for the signed-in user (`null, 0` if never saved) |
| `/api/wallet` | PUT | body `{ data, base }`: 200 `{ ok, version }`, or 409 `{ conflict, data, version }` |
| `/api/account` | DELETE | body `{ confirm: "delete my account" }`: deletes user, linked accounts and wallet |
| `/api/auth/*` | * | Auth.js (Google OAuth, CSRF, callbacks) |

**Schema** (`src/backend/db/migrations.ts`)
- `users`: `id uuid` (the key everything references), `email` (unique, lowercase, *can change*), name, image,
  created_at, last_login_at.
- `accounts`: `(provider, provider_account_id)` → `user_id`. Google's account id is permanent.
- `wallets`: `user_id` → one JSON `data` blob (whole WalletState) + `version bigint` + updated_at.
- `schema_migrations`: applied migration ids. `legacy_wallets` (old text-keyed table) may exist and can be dropped.

**Migrations:** append a new entry to `migrations`; never edit a shipped one. They run automatically once per server
instance on first `db()` call (one transaction each, advisory-locked, safe under concurrency), or via
`npm run db:migrate`. Write statements so they're safe to re-run (`IF NOT EXISTS`, `ON CONFLICT`).

**Identity:** without a DB adapter Auth.js gives each sign-in a random `token.sub`. Never use `sub` as a user key.
The `jwt` callback runs `resolveUser()` at sign-in (match on Google account id, then verified email, else create)
and stores `users.id` as `token.uid`; `session.user.id` is that uuid. `currentUserId()` reads it, with a find-only
email fallback for old sessions. Sign-in requires `email_verified`.

**Sync protocol:** server-issued versions, not device clocks. The client sends the version it last saw (`base`).
The repository's upsert only writes if the stored version equals `base`; the new version is
`GREATEST(now_ms, old + 1)`. On 409 the client three-way merges and retries.

## Frontend

- **Wallet:** `frontend/state/wallet-store.ts`, a `useSyncExternalStore` store over localStorage
  `perkfolio:wallet:v1`. Every change goes through `walletActions` and is stamped `updatedAt`. Other tabs' changes
  arrive via the `storage` event. `subscribeWallet` (sync loop) fires only for this tab's edits.
- **Cloud sync:** `frontend/components/cloud-sync.tsx` (mounted in the root layout). Pulls on load, focus and
  every 30s; pushes 800ms after an edit; flushes when the tab is hidden. It keeps `perkfolio:sync:v2` = `{ account,
  version, base }` and merges with `mergeWallets3(base, local, remote)` from `shared/lib/wallet-merge.ts`.
- **Account:** `frontend/state/account.ts` (from `/api/me`) and `frontend/components/account-menu.tsx` (sign in/out,
  sync status, Sync now, Delete account).
- **Bundles:** client islands import data-free helpers (`shared/lib/ratios.ts`, `transfer-dates.ts`, `user-facts.ts`,
  `account-history.ts`, `features/points/ratio-pill.tsx`), never the Points & Miles index, and the card files name
  partners from `transfer-routes.ts`; `tests/point-value.test.ts` walks the imports to keep it that way. An airport page
  gets its own airport's nav data as a prop, and the 3D map loads when it's shown. The dynamic routes export
  `ensureStatic = "navigation"`, so an unknown id answers 404 on its first request.
- **Rendering:** anything reading `new Date()` or localStorage renders after hydration (`useHydrated()`), or
  prerendering breaks. `useSearchParams` needs a `<Suspense>` boundary. Filters live in the URL so results can be
  shared: views write them with `history.replaceState` (Start here uses `pushState`, so Back works) and drop values
  they can't use.
- **Going to another page:** it opens at the top (`data-scroll-behavior` on `<html>` lets Next.js jump there past our
  smooth scrolling, and `site-header.tsx` takes care of the few pixels Next.js leaves under the sticky header, but not
  on Back and Forward, which go where you were), and the keyboard goes on from `<main>` when what had the focus is gone.
- **Other storage:** localStorage `perkfolio:strategy:v1` (prefs, not synced), `perkfolio:airport-map:v1:<CODE>`,
  `perkfolio:banner-dismissed`; sessionStorage `perkfolio:compare:v1` (compare selection).

## Lounges

- **Access:** `/lounges` (search, big-airport tiles, directory, guest finder) and `/lounges/[code]`. Rules live in
  `shared/lib/lounge-access.ts` (`accessFor`, `refusedAt`, `isClosed`, `accessibleCountByAirport`); the directory part
  (`terminalsAt`, `gateOf`, `bigAirports` = 5+ lounges, U.S. first, no card data) is `lounge-directory.ts`, which pages
  that only list airports import. A lounge's own rule can turn a card away (`locationRules[].notAdmitted`: Arlanda
  admits only the consumer Platinum); a lounge with `cardAccessUnconfirmed` (Plaza Premium First) opens to no card; a
  `closed` lounge (dated `from`/`until`, checked against the visitor's date after hydration) shows "Closed until …" and
  is left out of access counts, nearest lounges and the automatic destination. With no cards to check (an empty wallet),
  airport pages show every lounge and price guests with every card's rules, as the finder does. Tiles, the directory and
  the concourse overview count open lounges only ("5 of 5 open lounges · 1 closed", `openOfLabel`). `airport-geo.ts` has
  the point each airport's map files and "Use my location" are measured from (changing one means rebuilding that
  airport's map, a test checks, and moving what `map-fixes.ts` draws on it by hand) and `terminalOrder` where natural
  sorting is wrong (ATL's T, A–F); add both for a new airport. The schematic concourse overview (`terminal-map.tsx`,
  folded under the 3D map) spaces pins by the gate parsed from `location` ("near gate B18").
- **Where you are:** `place-picker.tsx` takes a terminal, gate or place in the visitor's words ("T4", "gate b 32",
  "TBIT", "haven't cleared security at terminal 1", a lounge). `shared/lib/place-words.ts` reads the words (flight
  numbers, waits, group sizes and checkpoint numbers aren't gates; "22B" is gate B22; "5B" is Terminal 5, unless there's
  a gate B5) and `place-search.ts` scores the airport's zones against them by name, `aliases` and gate rules. The list
  and the map follow the typing once one place clearly leads (`clearWinner`); otherwise the page asks, with one-tap
  choices ("before security" asks which checkpoint). A lounge that was picked outlasts the pauses while a gate is being
  typed; it's let go once you settle on a place that can't walk to it. Words that only describe ("main hall", "north")
  ask unless they're a place's whole name, a name several zones share is an alias on each (Honolulu's "Terminal 2"), the
  airport's own name ("Haneda Terminal 3") says nothing about which place, and a lounge brand that isn't at the airport
  never leads to another lounge. The address bar holds a place's value (`B32`, `@8:5` = gate 5 in zone 8, `@4`,
  `landside:4`) or the unclear words (`placeValue()`); `resolvePlace()` reads both. A visit starts afresh (`AirportView`
  is keyed by the router's `bfcacheId`), and going Back shows what the address says. The box on `/lounges` takes airport
  and place together ("JFK T4": `airport-query.ts`, with `airport-places.ts` loading the nav data only then); an airport
  you're flying to or came from (`Leg`) comes after the one you're at. A tap on the map or "Use my location"
  (`use-location.ts`; refused when vaguer than 250 m) is an exact spot (`Origin.at`) that stays in memory: never sent,
  stored or put in the URL. Neither can tell which side of security you're on, so in a terminal they count as past it
  and "Not through yet?" switches; in a hall no gates share they count as before it (`placeAt()`'s `beforeSecurity`).
  Nor can they tell floors apart: where areas with other lounges or flights are one above the other (`orIn`: Frankfurt's
  A and Z gates), the page asks which one you're in, by the gates each has at that stand (A50 or Z50), or by the halls'
  names when both have that number (Delhi's gate 27).
- **Finding your airport:** "Use my location" under the search box on `/` and `/lounges` (`find-my-airport.tsx`) opens the
  airport you're at and hands the spot over in memory (`phone-location.ts`, good for a minute, gone once read), so its page
  picks the closest lounge without a second tap. `shared/lib/nearest-airport.ts` decides: away from every airport, or when
  the spot is too rough to choose, it offers up to three airports with their distances instead.
- **Location privacy:** one `getCurrentPosition` per tap, never `watchPosition`. `onLeavingApp()` clears everything taken
  from the phone when the app is hidden or closed, as do opening another page and 15 minutes passing. A place that came
  from the phone never goes in the URL (`isFromPhone`), the route cache, storage or a request, and airports suggested from
  it aren't prefetched. The CSP in `next.config.ts` lists every host a page may contact.
- **Directions:** `shared/data/airport-nav.ts` describes every airport in the directory as zones (gates, checkpoints,
  airside train/walk/bus links with minutes and optional `caution`, `connectingOnly` for a bus you can't take from
  outside security, `stopsAtGate` for the gates a bus stops at when a good source names them, and `landside`, the way
  between terminals before security, `exceptFor` those with another, like Singapore's Terminal 4, whose passengers go
  through their own checkpoint: `ownCheckpointOnly`, as the way back to it after security has rules);
  `shared/lib/wayfinding.ts` routes with Dijkstra (cautioned links cost extra) and falls back to leave → landside →
  re-clear security. `measured-route.ts` then measures the walks on the drawn way, on the ways without each of its links
  and, from before security, on the way over to the lounge's own checkpoint first (where terminals have a way between
  them outside, `landside.minutes` > 0), so the way is the quickest and "closest" is by distance walked, and writes the
  steps (which way out of the gate's door, "straight" only when the wall by the gate agrees, and none at the end of a
  long arm; gates passed), whose whole minutes add up to the total (a short one is "under 1 min"); trains, buses, trips
  outside security and security lines keep the nav's minutes, and so does everything when there's no map
  (`minutesBetweenPiers` for a terminal whose piers are far apart). A lounge marked `beforeSecurity` is reached without
  any, and from the gates by going out of it first: those come after the others and say what you leave (`Route.leaves`:
  "before security"; `"likely"`, when sources disagree, says so: Monterrey's Terminal B). If you haven't gone through
  security, its row says "security after" (`Route.clearsAfter`), and one in another terminal ranks by the way there and
  back (`Route.minutesBack`), since you still go through your own checkpoint. Two kinds of zone have no gates because
  they're before security: a public building joined to a terminal (`landsideOf`: Singapore's Jewel) and a hall where
  people only check in and clear security, with a train from there to the gates (`checkInOnly`: Denver's Jeppesen
  Terminal; Orlando's main terminal is two, one for each checkpoint); no way after security leads back through one. A
  terminal that's closed says so in its name (Los Angeles's Terminal 5). Any lounge can be picked. Add a new lounge's
  terminal string to a zone's `terminals`. Times are estimates; re-verify links when airports announce construction.
- **Which lounge is the closest:** only ones you can use rank. `ownTerminalOnly` leaves out lounges across a landside
  trip: `security` where you can only clear security in your own terminal, or it isn't confirmed that you may use
  another's (Heathrow, Arlanda), `lounges` where they only take their own terminal's passengers (Toronto); a lounge with
  `flightsFromZones` takes only passengers of those zones (Cancún's Terminal 3), and its notes say so. Picking one still
  shows where it is and why you can't go (`offLimits`). A zone or lounge with `flights` (Amsterdam: within or outside
  the Schengen area) is for those flights: ones past passport control (`Route.otherSide`) come last, under their own
  heading, and are never picked for you. Before a place is given at an airport with more than one checkpoint, nothing is
  called "nearest" (`nearestNeedsOrigin`). The automatic destination follows the filters and, when cards are checked, is
  only ever a lounge they open; with none, there's no destination and the panel says why. Equally near lounges list
  Priority Pass ones after a card's or an airline's own.
- **Exact spots:** a pin stands at the lounge's own coordinates (`Lounge.spot`: for one whose directions name no gate,
  or none on our map; check it again when the lounge moves), else by the gate in its `location`, at a landmark it names
  (`LANDMARKS` in `airport-map.ts`: "between Concourses D and E") or by the lounge it's next to (`neighbor()`). With
  none of these (`spotKnown()` is false) the way is `approx`: as far as every other such lounge in that terminal,
  without a distance, marked "Exact spot not known", with a dashed circle on the map in place of a door. So give a
  lounge its nearest gate ("near gate B18") whenever a good source names one, and never a guess: `gateOf()` reads the
  first gate in the text and skips a range ("gates 40–59"). What a checkpoint checks (`Route.clears`: Singapore's are
  immigration, with security at the gate) words the steps and questions (`checkpointWord()`).
- **Check-in:** lounges that take it before you arrive are in `shared/data/travel/lounge-check-in.ts`: U.S. Centurion
  and Escape Lounges and a few abroad, each with its id in American Express's lounge directory (`appId`) and its page on
  queue.americanexpress.com (`webPage`; none where only the app has it). `checkInFor()` offers it for an open lounge you
  can reach, to cards that open it through its own network (no Priority Pass), and at Escape Lounges only to the cards
  Amex's directory gives it to (`cardsAtEscapeLounges`: not the Delta Reserve). `lounge-check-in.tsx` links straight to
  that lounge in the Amex app (`amexapp://loungeFinder`) on touch devices and to the web page on others: with the
  directions, on the lounge's row, and on the map's card once you arrive. Delta has no check-in ahead, so Sky Clubs get
  a tip about its app instead.
- **Airport map:** `lounge-map.tsx` shows the 3D map (`map3d/`, WebGL2 without a library: `engine.ts` draws,
  `geometry.ts` makes the meshes, `camera.ts` has the view math, `overlay.ts` places pins and labels, `gestures.ts`
  handles input, `way-card.tsx` has the time and the steps), or the flat SVG one (`airport-map.tsx`) in a browser
  without WebGL2 or when the 3D code doesn't load. The way runs from the gate, the exact spot, or the middle of the
  terminal (`zoneMiddle`) to the chosen lounge. Every lounge whose spot you can see (not off the map or under a card)
  has a pin, clear of the line, You, the controls and the other pins, and its name where there's room; the chosen one's
  stands in sight below the step card at the end of the way, and a step that ends close to it shows the rest of the way
  too (`wayView`). What starts on the map is the map's: one finger moves it, two zoom, turn and tilt it, and the wheel
  zooms it (a page scroll that comes past goes on); the page scrolls from anywhere else, so some of it must stay in
  sight around the map. Safari has its own events for a trackpad pinch (`gesturechange`). The map moves smoothly: wheel,
  keys and zoom buttons ease (`easeTo`), and it glides on when let go (`glide`), neither with reduced motion; slow
  devices get fewer pixels only while it moves, and idle animation waits while the page scrolls. Until the map is here,
  the list shows placeholders, for four seconds at most (`PATIENCE_MS`), then our own estimates.
- **Map files:** each airport has two: its map (outlines, gates, runways: what routes are found on) and its scene
  (aprons, jet bridges, nearby buildings, parked planes for scale, and water out to 10 km, each area with its islands
  after its outline: scenery the map works without). List a new map in `shared/data/airport-map-files.ts` (a test
  checks); without one the browser builds it from overpass-api.de, caches it, and says so when that fails. `maps:build`
  keeps an existing map, since its routes are tested against that outline, unless `--replace`: use that when an airport
  opens or renumbers gates (fetch it again first), then add the new zone to `airport-nav.ts` and run the route tests.
  Where OpenStreetMap is behind or wrong, fix it in `scripts/map-fixes.ts` (buildings, and `strayGates`: labels where
  there's no such gate; `why` says what's behind) or `GATE_LABELS` in `osm-airport.ts` (gate numbers that aren't the
  signs'), and drop the entry once it has caught up; `gate-refs.ts` reads labels that stand for several gates
  ("C15/C16", "A1A-D"). `MapCredit` ("© OpenStreetMap contributors, Overture Maps Foundation") goes wherever a map
  shows, linked to `/about#maps`, which names the other sources of the buildings and roads: `maps:fetch` prints the ones
  it finds, so add a new one there.
- **Routes on the map** stay inside buildings: `shared/lib/walkable.ts` rasterizes outlines (minus courtyards) into a ~3
  m grid (A* down the middle of corridors, then string pulling) and `shared/lib/airport-map.ts` splits it into zones by
  building and gate (IAD's "Concourse A & B" belongs to both; zones one above the other, like Amsterdam's Pier D, or
  that nothing on the map divides share their cells: `ZoneIndex.sameFloorPlan`; so do zones around a gate they share; a
  zone that reaches into a building with another name lists it in `alsoInBuildings`), keeps pins (~9 m in from the wall,
  never in a jet bridge) and You inside, and walks each leg through the doors between zones, then straight across open
  halls (`withShortcuts`). A walkway OSM lacks (ORD's B–C tunnel) is a dotted connector (≤ 300 m, or as long as a named
  walkway's minutes, only on a nav walk link); trains are dashed hops between stations; buses and trips outside security
  are arcs that keep off buildings and runways. A bus stops at the gate its link names (`stopsAtGate`), or between the
  numbers either side when the map hasn't got that gate. The page builds all this in idle-time steps (`prepareMapStep`),
  never in a render.
- **Guest cost:** `shared/lib/guest-cost.ts` (`GuestCost` on lounge rows, `GuestCostFinder` on `/lounges`): guests
  beyond `freeGuests` × the card's `guestFeeUsd`. A null fee shows "Fee not published", never the network's usual fee
  (issuers price one network differently); spend unlocks, `guestLimit`, `guestPasses`/`passesOnly`, `localFees` and
  `locationRules` (Centurion Lounges abroad, Capital One Landings, Arlanda) adjust it, and a Priority Pass co-pay comes
  from the lounge's notes. Best card: cheapest, then no co-pay, more spare free guests, unlimited visits; none when a
  card whose fee isn't published leaves fewer guests to pay for (`unclear`). A location rule with its own prices
  replaces the card's child rate too, and lounge rows label the card's terms as U.S. terms next to the lounge's own.
- **Photo:** an airport with `airportPhoto(code)` shows it beside its lounge list (`AirportPhoto`), credited in full.

## Points & Miles

Views in `frontend/features/points/`. Pages server-render the full content; the wallet personalizes it after hydration
(`useWalletReach()`). Anything that depends on today (live bonuses, days left, scheduled ratio changes, a dated
listing that has ended) renders after hydration: `useWalletReach()` returns `today` (`localIsoDate()`) and `data` =
`pointsDataOn(today)`, and views pass `data` to the helpers so no ratio stays stale (card pages' partner pills too).
- **Data** (`shared/data/points/`): generated modules (Data pipelines) plus `types.ts` (fixed lists: `PROGRAM_IDS`,
  `BANK_CURRENCY_IDS`, `REGIONS`, `PROGRAM_BRIDGES`; ids are URL slugs, never rename one; add an id here and in
  `program-names.ts` before the importer uses it), `card-partners.ts` (`transferPartnerNames()`) and `index.ts`
  (lookups: `programList`/`programRef()` cover programs with or without a guide, `airlinesBookableWith`, photos).
- **Logic** (`shared/lib/points.ts`): `currencyOfCard()` classifies every card (`LIMITED`: transfers need another card;
  `CASH_ONLY`), `reachablePrograms()`/`sweetSpotsFor()` take the best ratio across currencies, card-specific rows and
  bridges (Virgin Red → Flying Club, `TransferRoute.via`; direct wins a tie), `liveBonuses()` hides a bonus the day
  after it ends, `milesPlan()` lists direct routes then bank → hotel → airline (hotel minimums and steps, bonuses only
  for their cards and up to their cap), `bookingOptionsFor()` answers who can book an airline (reachable programs
  first, the own program leading, then by what a bank point is worth there: ratio × the program's value), `ratioLabel()` writes
  ratios in smallest whole numbers (1:0.8 → "5:4"), `partnerOn()` applies a scheduled ratio from its date.
- **Photos:** files in `public/photos/`, credits in `photos.ts`. Show one with `PhotoFrame` ("Photo: author · license",
  linked to the source; a region gradient when there's none) or `PhotoAttribution` (title linked to the source, license
  to its terms), both in `frontend/components/photo-frame.tsx`. Region photos appear on sweet spots (a landmark photo only on spots that go there:
  `sweetSpotPhoto()`, `LANDMARK_PLACES` in `points/index.ts`), airport photos on
  their lounge page; `/about#photos` lists every photo a page shows (`shownPhotos()`), so extend it with any new place.

## Point values

One value per point, everywhere: every page calls `shared/lib/point-value.ts`, never a copy of the numbers.
- `resolvePointValue(id, ctx)`: the user's own value (`ctx.own`, set on the tracker's Points tab), else the published
  median (`valuations.ts`: the middle of TPG, Upgraded Points and NerdWallet, or the mean of two), else a card file's
  `pointValueCents` only for points no outlet values, else undefined: pages ask for the user's own value
  (`noValueReason()`), never estimate. With `ctx.cards` (the wallet) an outlet's figure for those cards replaces its
  headline one (`valueForWallet()`: NerdWallet's lower Chase figure; its Citi one is in `IGNORED_VARIANTS`, since those
  wallets' points are locked cash back). Results carry `basis` (`own`, `median`,
  `estimate`, `cash`) and the published figures.
- `cardPointValue(card, ctx)` counts the card as held: cash back is 1¢ (own values never apply); a `LIMITED` card is
  cash back until `ctx.cards` holds one of its `unlockedBy` cards, then it's worth the currency's value. The currency
  follows the same rule: a bank currency the wallet earns only on locked `LIMITED` cards resolves to 1¢ (`locked`), so
  the tracker, the deal calculator and card pages agree. Locked comes before the user's own value: theirs applies once a
  card in the wallet transfers the points (the Points tab says so), and `unlockedValue()` is what they'd be worth then
  (the card page's "Combined" and the deal calculator's note). A credit paid in points (`Credit.points`, Venture X's
  anniversary miles; always annual) stores its value at the median (a test checks) and `creditValue()`,
  `creditPeriodValue()`/`annualizedCredits()` value it with the visitor's context: card pages and tiles through client
  islands (`credit-values.tsx`, `credits-per-year.tsx`), the tracker through `statusFor(…, amount)`, the next-card
  ranking through `firstYearValue()`, which leaves out credits that post only at renewal (`Credit.afterRenewal`). Card classification (`currencyOfCard`, `classifyCard`) lives in `shared/lib/card-currency.ts`
  with no Points & Miles data, and point-value imports only the data modules it needs (a test keeps the big ones out).
  `returnPercent()` ranks Which Card? and Start here; `estimateRewards()`, `welcomeValue()`, `firstYearValue()`,
  `rankNextCards({ values })` and `stayPoints({ values })` go through it.
- In the browser `useValueContext()` (`frontend/state/point-values.ts`) gives `{ own, cards }` only after hydration, so
  the server render (medians) matches. Text naming the source uses `MEDIAN_SOURCE`, `VALUE_OUTLETS`,
  `VALUE_EDITION_LABEL` and `basisSentence()`; cents print with `formatCents()`. `/about#methodology` explains it.

## Card strategy and trackers

- **Rules** (`shared/data/strategy/application-rules.ts`): `basis` `official` (the issuer's wording) or `widely
  reported` (two or more outlets agree). Effects `ineligible`/`no-bonus` block, `bonus-at-risk` warns, `likely-denied`
  blocks unless `soft`; `counts` says what a numeric rule counts, `appliesWhen` ties a rule to an answer (BofA 7/12 vs
  3/12), and `appliesTo: []` rules cover cards we don't list (recognized in a history by `other-products.ts`). Rule
  names match the effect: a "may" rule is never titled "blocked".
- **Expiration** (`expiration.ts`): `rule` `never` | `inactivity` | `fixed-term` | `while-account-open`, plus `change`,
  `expiryResumes`, `caveat` and `cardExemption` (no expiry while the user holds the co-brand). `programs.ts` derives the
  program list from the Points & Miles ids (names and units from `program-names.ts`, so the tracker doesn't load the
  guides); a program has a policy, a `missing` entry, or neither when the research didn't cover it (Copa ConnectMiles),
  and pages then say no policy is confirmed. `programForCard()` follows `currencyOfCard()` for listed cards.
- **Wallet fields** (optional, `version: 1`, validated in `parseWallet`, merged by `id` in `mergeWallets3`, capped by
  `WALLET_LIMITS`): `applications` (`undefined` = history not set up, so rules that need it are unknown; `[]` = nothing
  to add; `opened`/`closed` as `YYYY-MM` or `YYYY-MM-DD`; `bonusEarned` `YYYY-MM` or `NO_BONUS`, absent = not recorded:
  bonus rules ask, unless the card is older than `BONUS_POSTS_WITHIN_MONTHS`, then a caveat; `authorizedUser`),
  `balances`, `certificates`, `redemptions`; lists merge by `id`, balances per program key (the more recently
  `updated` wins). Form text goes through `cleanLabel`/`cleanNotes`.
- **Eligibility** (`shared/lib/eligibility.ts`, pure): `evaluateCard(card, historyContext(wallet, today, facts))` gives
  each rule `eligible`, `warning`, `unknown` (with `missing` or a `question`), `blocked` (`until`, `action`) or
  `notice`; card status is blocked > unknown > warning > eligible, notices never count, `caveats` say what wasn't
  checked.
  Day windows are exact, month windows take a month-only date as its last day, 5/24 counts calendar months
  (`chase524()`). Authorized-user cards count only where a rule says so.
- **Next card** (`shared/lib/next-card.ts`): `rankNextCards()` groups eligible / warning / unknown / blocked (held and
  closed cards left out) and ranks by first-year value = welcome offer (`welcome-offer.ts`) + credits the user would use
  − fee. Only offers `bonusBasis()` counts add the bonus; at-risk, unconfirmed and "as high as" offers rank on credits −
  fee and show what the bonus would add.
- **Tracker** (`frontend/features/tracker/`): Points values balances like everywhere else and dates expiry from the
  policy (red under 30 days, amber under 90; a co-brand exemption needs the user's own card, never an authorized-user
  one); Redemptions compares only redemptions that have a valuation. Prefs (`frontend/state/strategy-prefs.ts`):
  `cpp` (own values), `usable` (credits they'd use), `facts` (answers to rule questions).

## Travel tools

`/tools` lists every tool (`frontend/features/tools/catalog.ts`, also Start here's result icons). A tool page is a
thin route with a `ToolHero` and its client view in `<Suspense>`; results live in the URL, so they can be shared.
- **Distance:** `shared/lib/geo.ts` (haversine, R = 6,371 km; flight time = 30 min + 1 h per 530 mi; arcs that don't
  break at the date line), `shared/lib/airports.ts` (search with `METRO_AIRPORTS`, `parseRouteParam`). The airport list
  is fetched only by tools that need it (`frontend/state/airports.ts`), never bundled. Credit "Airport data:
  OurAirports (public domain)" wherever it shows; destinations link to sweet spots via `travel/regions.ts`.
- **Hotel points** (`shared/lib/hotel-points.ts`): room rate (taxes only where `taxesEarn`) × brand rate + elite bonus,
  plus the total charged × the card's rate (another chain's co-brand earns its `baseRate`). A null (`basePerDollar`,
  `taxesEarn`, a tier's `percent`) isn't counted, and the page says so.
- **Start here** (`shared/lib/start-flows.ts`): five flows of 2–4 one-tap questions (`when`, `accepts` for shared
  links) that end on links with parameters filled in, only ones their pages read (a test checks each key).
- **Baggage, entry requirements:** search never matches letters inside a word (`shared/lib/airline-search.ts`,
  `entry-search.ts`); dates and sources render through `shared/lib/travel-format.ts` and `SourceLinks`
  (`frontend/components/source-links.tsx`), which names pages, not addresses.

## Data pipelines

Facts come only from verified research or the issuers' and programs' own pages. The research lives outside the repo
in two directories: A (transfers, programs, sweet spots, photos) and B (everything else). Per track, read
`<track>.final.json` when it exists, else `<track>.verified.json` (never the drafts or `.gapfill.json`), and only the
confirmed lists: nothing under `rejected`, `stillMissing`, `unconfirmed`, `pending` or `notResearched`. In the data,
`null` means "not confirmed" and pages say so. Keep `asOf`/`lastVerified` and `sources` on every record, link only
official sources for fees and entry rules, and keep research-process wording out of what visitors read.

**Points & Miles:** `npm run points:import -- --a <A> --b <B>` (or `POINTS_RESEARCH_A`/`_B`; `--dry-run` prints counts,
what it applied and skipped and what would change; `--no-change-log` keeps the transfer tracks' partner list as is)
rewrites these modules in `src/shared/data/points/`; never edit them by hand:

| Dir | Track(s) | Writes |
| --- | --- | --- |
| A | `transfers-a`, `transfers-b` | `currencies.ts`, `transfers.ts`, `transfer-routes.ts` (names only, for card data) |
| A | `programs-air-a`, `programs-air-b`, `programs-hotel` | `programs.ts` |
| A | `sweet-flights-a`, `sweet-flights-b`, `sweet-hotels` | `sweet-spots.ts` (featured order) |
| A | `photos.verified.json`, `photos.auto.json` | `photos.ts` |
| B | `booking-rules-a`, `booking-rules-b` | `booking-rules.ts` |
| B | `who-can-book` (+ the flight sweet spots) | `airlines.ts` |
| B | `valuations` | `valuations.ts` (the site's only point values) |
| B | `transfer-extras` | `hotel-transfers.ts`, `transfer-bonuses.ts`, `partner-changes.ts` |

It validates every id, date and https URL (and writes nothing on a problem), applies the dated partner-change log's
in-effect entries to the partner list (scheduled ratios ride on their row), writes prose as the pages do (`prose()`:
dates in words, ratios as the pills write them), and takes a photo only when its file is under `public/` with every
credit field and a CC0, public-domain, CC BY or CC BY-SA license. Its curation rules (`REWRITES`, `CARD_SPECIFIC`,
`ROW_FIXES`, the other `*_FIXES`, `SUPERSEDED`, `EXTRA_AIRLINES`) reword, complete or skip single entries, each backed
by a source; each matches exact content, so it lapses when the research changes, and the run lists lapsed ones (delete
them). Re-run when research lands, then run the checks.

**Strategy and travel:** `strategy/application-rules.ts` and `expiration.ts`, and `travel/baggage.ts`,
`entry-requirements.ts`, `hotel-earning.ts` and `lounge-guest-rules.ts` were transcribed from B's tracks of the same
names (`expiration-policies` for expiration) into typed consts in the research's own shape (`types.ts` beside them,
additions marked "Added"). There's no importer: to refresh one, rebuild the whole object from the new research, keep
the export name and every `asOf`/`lastVerified`/`sources`, and run `npm test`. `travel/seed-status.ts` says where each
travel dataset stands (`verified`; `seed`, with a `// SEED DATA` header and a "Preview data" notice; or `{ partial }`,
shown as "Partly verified"). A card-data clause the research rejected is taken out of the card data (never shipped);
one it couldn't confirm but that stays is listed in `travel/card-term-checks.ts` (empty now) and shown with a note
through `checkTerms` (`shared/lib/card-terms.ts`) on lounge rows, card pages and Compare; drop an entry when the card
data is fixed.

**By hand:** lounges (`shared/data/lounges.ts`), `airport-geo.ts` and `airport-nav.ts` (a new airport needs all three, then
`maps:fetch` and `maps:build` for its map; in the U.S. also its state, `STATES` in `airport-query.ts`). `npm run
airports:build` downloads OurAirports' CSV (or takes a path) and keeps scheduled-service airports with an IATA code,
biggest first.

## Security rules (keep these true)

1. **User identity comes only from the session.** Never accept a user id, email or account id from the request.
2. **Every route that touches user data uses `withUser`.** Routes that change data pass
   `{ mutation: true, json: true, maxBytes, perMinute }`. That gets you the same-origin check (`Origin` /
   `Sec-Fetch-Site`), JSON-only bodies, size limits, a per-user rate limit, 401/403/429 handling, `no-store`
   caching and generic 500s.
3. **Validate everything from outside** with `parseWallet()` (`shared/lib/wallet-schema.ts`) and store only its
   output. Extend the schema when you add a WalletState field, and add a test.
4. **SQL only through tagged templates** (`` sql`... ${value}` ``) so values are parameters. Never build SQL strings
   from input. `sql.query(text)` is only for the static migration statements.
5. **No CORS headers** on API routes, and keep the security headers in `next.config.ts`. They block framing, set
   nosniff, HSTS and a narrow CSP.
6. **Secrets stay server-side.** Only `NEXT_PUBLIC_*` reaches the browser (none are used). Never log emails, tokens or
   wallet contents: use `tag(userId)`. Never commit `.env*` files.
7. **Errors shown to users never include internals** (DB messages and stack traces go to logs only).
8. Destructive endpoints need an explicit confirmation body (see `/api/account`).
9. After touching auth or API code, re-run the checks in "Testing" and `npm audit --omit=dev`.

## Card data

Cards live in `src/shared/data/cards/{amex,chase-bilt,other}.ts` (types in `src/shared/data/types.ts`). When editing:
- keep `lastVerified` current;
- add earn-rate specs in `src/shared/data/calculator-rates.ts` for new cards (`only` for a rate that holds for some
  purchases, `brand` for a co-brand's airline or hotel category, which the calculator counts only when the visitor says
  their spending is with that brand, `chooseOne` for a top-category or pick-one bonus), and classify them in
  `currencyOfCard()`;
- `pointValueCents` counts only for points no outlet values, and `welcomeOfferValue` only for offers that can't be
  valued from their points and cash (free nights);
- a card that earns a bank currency gets `transferPartners: transferPartnerNames("<currency>", "<card id>")`, never a
  hand-written list; every lounge network the issuer lists goes in `loungeAccess`, with guest rules in
  `travel/lounge-guest-rules.ts`;
- put images in `public/cards/<id>.webp` mapped in `src/shared/data/card-images.ts`.

**Never rename a card or credit `id`**: they're keys in saved wallets (so are program ids, which are also URLs; network,
lounge and rule ids are referenced across the data). A scheduled Claude task runs on the 1st of each month to verify
terms and open a PR (paths listed in its prompt match this layout).

## Environment

`.env.local` (gitignored), from SETUP.md:
- `AUTH_SECRET`, `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` enable sign-in.
- `DATABASE_URL` enables sync.

The app runs with none of them, in local-only mode. **`DATABASE_URL` from `vercel env pull` is the production
database.** Use a Neon `dev` branch for local work, or leave it unset. Env var changes on Vercel need a redeploy.

## Testing

- `npm test`, `npx tsc --noEmit -p .`, `npm run lint`, `npm run build`.
- What the tests hold the code and data to (fix the cause; don't loosen a test):
  - `wallet`: three-way merges, `parseWallet` caps and formats, new fields survive sync, a full wallet < 256 KB.
  - `lounges`, `wayfinding`, `walkable`, `airport-map`, `airport-routes`: coordinates for every airport with lounges,
    nav data that puts every lounge in a zone, and routes on every pre-built map from every gate that stay in the
    buildings (trains at stations, arcs off buildings, pins by their gates). `airport-routes` is the slow one.
  - `place-search`, `airport-query`, `gate-refs`, `measured-route`: places typed in words, gate labels, steps that add up.
  - `lounge-check-in`: app and web links to the very lounge, only for cards that open it through its own network.
  - `map3d`, `map-build`: camera, meshes and pins of the 3D map; maps, scenes and nav for the same airports, each map
    measured from its airport's coordinates, nothing standing in water, islands left dry, the sea going on past the
    picture, and every map fix still at work.
  - `points`: generated modules are valid (ids, references, ratios, regions, ISO dates, https URLs) and follow the
    change log; every card is classified; every photo is credited and openly licensed, every file under
    `public/photos/` has a credit, and the About page credits every photo a page shows.
  - `point-value`, `welcome-offer`: every tool lands on the same value per currency, and no page keeps its own copy.
  - `eligibility`, `trackers`: issuer rules (windows, 5/24, families, unknowns, authorized users), rule names that match
    their effect, expiry and co-brand exemptions, anniversary credits from the card history's open date.
  - `travel`: distance math, hotel and guest-cost rules, sourced and dated records with real card and network ids, no
    research-process wording, seed headers in step with seed flags, tool tiles and Start here results on real pages.
  - `navigation`: every menu and footer link opens a page (tracker tab, About anchor), and every page is linked from
    the menus or the footer, or from a list page that is (`UNLINKED` and `PARENTS` in the test).
- **Manual API checks** against `npm run build && npm start` with test `AUTH_*` values: signed-out requests → 401,
  cross-origin `Origin` → 403, `text/plain` body → 415, over 256 KB → 413, bad wallet → 400, more than 60 PUTs a
  minute → 429.
- **Two-device sync:** sign in on a normal and a private window, mark a credit used in one, focus the other. The
  account menu shows "Synced · time" or the error.
