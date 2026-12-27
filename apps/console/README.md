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
