# Rokkhok design system

See it live at `/design`. Tokens and classes are in `apps/web/app/globals.css`, shared parts in `apps/web/components/ui.tsx`, the page frame in `components/Chrome.tsx`, menus in `lib/nav.ts`.

## The idea
Rokkhok (রক্ষক) means protector. The mark is a shield over a river, with the sun above it. River channels are the one decorative pattern, and they appear only on dark teal panels.

## Colour

| Role | Token | Use |
|---|---|---|
| Brand: river teal | `--teal-600` `#0b726e` | Main action, links, the menu item you are on |
| Dark teal | `--teal-800` `#0a4748` | Welcome panels, the head of a policy card |
| Accent: marigold | `--sun-400` `#fbb93b` | Small highlights on dark teal, keyboard focus. Never text on white |
| Neutrals | `--ink`, `--muted`, `--line`, `--bg` | Text, borders, page. All lean slightly to teal |
| Meaning | `--ok`, `--warn`, `--danger`, `--info` | Status only, never decoration |

Teal was chosen because green, blue, pink, orange and purple are already strongly tied to other insurers and wallets in Bangladesh. That is our own judgement, not a trademark search. **The name, the mark and the colour need a trademark check before launch.**

## Type
Anek Bangla for both languages (open licence, served from our own app). Weights: 400 text, 600 labels and buttons, 700 titles. Numbers in tables line up.

## Rules
1. One main (filled) action in each section.
2. A status is words first, colour second. Use `<Status v="PAYMENT_PENDING" />`; never print a raw code.
3. Money and counts that matter go in `<Stat>`, not in chips.
4. Every text colour has at least 4.5:1 contrast. `lib/design.test.ts` checks it.
5. Staff get a side menu. Customers get links at the top, and a bar at the bottom on phones.
6. Write every customer text in English and Bangla. A test checks this for product texts.
7. Use a token, never a new colour code.
8. Charts use `components/chart.tsx`: one axis, at most three series in the fixed order `--chart-1` teal, `--chart-2` amber, `--chart-3` violet. The order was checked for colour-blind readers. Every chart also offers its numbers as a table.

## Not done
Dark mode; Bangla for the older customer texts (parts of claims, policies and payment) and for staff screens (only their menu is translated); printed letters and e-cards in the new look.
