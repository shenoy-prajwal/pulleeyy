# pulleeyy brand

<img src="mark.svg" width="96" height="96" alt="The pulleeyy mark">

**pull + eye: an eye on every pull request.** The mark is the Cluster: three linked components inside a ring. The changed one is lit orange at the top. The two below are its dependents, and they double as the eyes in the name.

## Files

| File | Use |
| --- | --- |
| [`mark.svg`](mark.svg) | The primary mark, in colour, on light or dark backgrounds. Use it from 24 px up. |
| [`mark-small.svg`](mark-small.svg) | Below 24 px: the ring and three dots, without the links. The app's favicon uses this one. |
| [`mark-mono-ink.svg`](mark-mono-ink.svg), [`mark-small-mono-ink.svg`](mark-small-mono-ink.svg) | Single colour, for print, embossing and one-colour contexts. |
| [`mark-mono-white.svg`](mark-mono-white.svg), [`mark-small-mono-white.svg`](mark-small-mono-white.svg) | White, for photography, dark panels and brand indigo. |
| [`app-icon.svg`](app-icon.svg) | App icon: the white mark on an indigo-to-navy field. |
| [`app-icon-light.svg`](app-icon-light.svg) | App icon, light: the colour mark on white. |

In the monochrome marks the top node stays solid and the two below drop to 72%, so the order still reads without colour.

## Wordmark

- **Type:** Space Grotesk 700, tracking −3% (`letter-spacing: -0.03em`). Inter for everything else.
- **Colour:** the double "ee" is the eyes, set in indigo; the rest is ink. On dark backgrounds, the text is `#F8FAFC` and the "ee" is `#A5B4FC`.
- **Lockups:** horizontal (mark, then the wordmark), stacked, wordmark only, and with the descriptor "for GitHub" in weight 500 and grey `#4B5563`.

In HTML:

```html
<span style="font: 700 56px/1 'Space Grotesk', Inter, sans-serif; letter-spacing: -0.03em; color: #12161C">pull<span style="color: #3B4BDB">ee</span>yy</span>
```

In the app, the header uses the mark at 24 px with the ring and links in the theme's accent colour, and the "ee" in the same accent ([`web/Logo.tsx`](../../web/Logo.tsx)).

## Clear space

Leave a margin of half the mark's height on every side. Keep text, edges and other logos outside that margin.

## Palette

| Name | Hex | Role |
| --- | --- | --- |
| Indigo | `#3B4BDB` | Ring, links, the "ee" |
| Ink | `#12161C` | Wordmark text |
| Change | `#F97316` | Top node: the changed component |
| Amber | `#FBBF24` | Lower-left node |
| Sky | `#38BDF8` | Lower-right node |

## Rules

- The name is always **pulleeyy**: lowercase, one word, even at the start of a sentence.
- Never capitalise it, or split it as "pull eyy".
- Never rotate the mark. The orange node stays on top.
- Never swap the node colours.
- Never put the colour mark on indigo or orange. On indigo, use the white mark.
