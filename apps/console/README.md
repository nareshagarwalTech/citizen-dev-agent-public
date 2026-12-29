# Citizen Dev console

The web app where people bring an idea or a bug, approve each step, and follow Claude as it builds. For what the whole
product does, see the [main README](../../README.md).

## Run it

From the repository root, with Node 22 or later:

```bash
npm ci
cd apps/console
npm run dev -- -p 3300
```

Open http://localhost:3300. Without any settings it uses an embedded database under `~/.citizen-dev-agent` and the local
passcode in `src/lib/env.ts`. Drafting and building need `ANTHROPIC_API_KEY`. Every setting is described in that file.

## Check it

```bash
npm run typecheck
npm test
npm run lint
```

## Under the hood

The platform admin can open **Follow a request** to see what each agent was sent, what came back, what the cache and
search did, and how each score was worked out. Prompts and replies are saved masked and deleted after 30 days
(`src/server/call-capture.ts`). Saving is on in development and off in production. Set `SAVE_PROMPTS=1` to turn it on
there: in the demo, anyone who can sign in can act as the admin, and masking works on patterns, so it can miss a secret.

## Agents and the daily limit

**Agent catalog** (`/agents`) lists every agent and its guardrails from `src/lib/agents.ts`. When you add an agent or change
a guardrail, change that file too: `src/lib/agents.test.ts` fails when it and the code disagree.

Claude pauses until midnight Central time once chat, drafting and builds have cost `DAILY_BUDGET_USD` in a day (default 25).
The check is in `src/server/daily-budget.ts`. Call it before any new model call or build.

## Try the change

From the build until the merge, a request shows its change running: the Vercel preview of its pull request, in desktop,
tablet or phone width. The page checks for a new version by itself (`src/server/live-preview.ts`). The client app decides
whether the console may show it in a frame (`frame-ancestors`, previews only); when it may not, the card opens the preview
in its own tab. Anyone with a preview's address can open it unless Vercel's deployment protection is on, so keep real
customer data out of preview databases.

## Brand

- **Name:** Citizen Dev. **Promise:** "Ideas become projects. Bugs get fixed." (`TAGLINE` in `src/components/brand.tsx`)
- **Mark:** an open "C" with a spark arriving in the gap. It is drawn in `src/components/brand.tsx` and
  `src/app/icon.svg`; the PNG app icons are `src/app/apple-icon.png` and `public/app-icon-*.png`. Change them together.
- **Colours:** variables at the top of `src/app/globals.css`, for light and dark. Use `brand` for actions and `spark`
  only for the logo and ideas; `ok`, `warn` and `danger` always mean a status.
- **Type:** Bricolage Grotesque for headings (`font-display`), Geist for everything else.
- **Words:** say what happens and who decides. Never promise that something ships without a person approving it.

## Screens and devices

Tailwind CSS 4 sets the oldest supported browsers: Safari 16.4, Chrome 111 and Firefox 128. Below the `lg` width the
sidebar becomes a menu, and below `md` the board stacks its stages. Touch screens get 44px controls and 16px fields.
