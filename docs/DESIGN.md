# Perkfolio: design

Next.js 16 (App Router, Cache Components), React 19, TypeScript, Tailwind CSS v4. `CLAUDE.md` holds the detail.

| Where | What |
|---|---|
| `src/app/` | Thin routes |
| `src/frontend/` | Components, page features, client stores |
| `src/backend/` | Server only: Auth.js, Neon, repositories, services |
| `src/shared/` | Pure data and logic: cards, lounges, wayfinding, wallet |
| `public/airport-maps/`, `airport-scenes/` | Map data built by `scripts/` from Overture and OpenStreetMap |

- Card, lounge and points data is static TypeScript.
- The wallet is in `localStorage`; sync uses server-issued versions and a three-way merge.
