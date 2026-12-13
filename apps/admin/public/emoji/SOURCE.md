# The colour emoji on the figures

The design sheets draw the figures of the shop's dashboard with Apple's colour emoji. Apple's set cannot ship in an
Android app, so the portal uses the closest licensed colour set: **Noto Emoji** (Google), the 3D rendering, which keeps
the glossy look the sheets have and is available under an open licence.

## Provenance

| | |
| --- | --- |
| Project | Noto Emoji — https://github.com/googlefonts/noto-emoji |
| Revision | `99701e07d3d1fe1bdbcdb14964547f0fd592966f` (`main` at the time of copying, 13 Dec 2026) |
| Files taken | `3D/png/128/emoji_u<code>.png`, copied unchanged |
| Licence | The project's `LICENSE` (SIL Open Font License 1.1) is copied here as `LICENSE.txt`. Its README says the emoji fonts are under the OFL and that "tools and most image resources are under the Apache license, version 2.0 (./LICENSE)"; the repository's own `LICENSE` file is the OFL text, so the OFL is what is recorded here, which is the stricter of the two readings. |

## The four files, and what each one is

| File | Code point | Emoji | Used for |
| --- | --- | --- | --- |
| `1f4b5-banknote.png` | U+1F4B5 | 💵 banknote | total sales |
| `23f0-alarm-clock.png` | U+23F0 | ⏰ alarm clock | in progress |
| `1f6cd-shopping-bags.png` | U+1F6CD | 🛍️ shopping bags | completed orders |
| `1f3f7-label.png` | U+1F3F7 | 🏷️ label | today's orders |

Fetch URL shape: `https://raw.githubusercontent.com/googlefonts/noto-emoji/99701e07d3d1fe1bdbcdb14964547f0fd592966f/3D/png/128/emoji_u<code>.png`

## What does not match

The sheets' four tiles are purple, green, amber and red — one emoji per figure chosen for its colour. Noto's emoji for
the same meanings are green-and-pink (bags), green (check), grey (stopwatch) and green (banknote). The shape and the
gloss match the sheets' character; the hues do not. Colour in this portal comes from the locked tokens, so the tile
behind the emoji carries the tone and the emoji stays its own colour. This is recorded, not hidden: a full-size export
of the sheet is needed to say which emoji the designer actually used.
