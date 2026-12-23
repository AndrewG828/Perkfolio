<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Comments

Do not write code comments unless absolutely necessary, such as a hazard the code cannot
express. Never use a comment to justify or excuse weak work. Fix the code instead.

## Project docs

`CLAUDE.md` is the working guide. `docs/PRODUCT.md` says what Perkfolio does, `docs/DESIGN.md` how it is built. To prove
a change on the real site, follow `.claude/skills/verify-perkfolio/SKILL.md`.
