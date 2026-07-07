# Cummin Landscape Supply — Brand Guide

Self-contained reference for designers, print vendors, and developers working on any
Cummin Landscape Supply asset (web, print, signage, email, vehicle, packaging).

**Company:** Cummin Landscape Supply
**Address:** 4180 Moreland Ave, Conley GA 30288
**Phone:** (404) 221-9285
**Email:** info@cumminls.com
**Web:** cumminls.com

---

## 1. Color Palette

### Primary

| Name | Hex | RGB | CMYK | Pantone |
|---|---|---|---|---|
| **Crisp** (Primary Blue) | `#0082CA` | 0, 130, 202 | C100 M35 Y7 K0 | PMS Process Blue C |
| **Vivid** (Primary Green) | `#00CE7C` | 0, 206, 124 | C70 M0 Y72 K0 | PMS 7479 C |

### Secondary

| Name | Hex | RGB | CMYK | Pantone |
|---|---|---|---|---|
| **Navy** | `#023F62` | 2, 63, 98 | — | — |
| **Expertise** (Black) | `#101820` | 16, 24, 32 | C82 M71 Y59 K75 | PMS Black 6 C |
| **Sufficient** (Gray) | `#AEB1B4` | 174, 177, 180 | C33 M25 Y24 K0 | PMS Black 6 C 30% |

### UI / Status (digital only)

| Name | Hex | Use |
|---|---|---|
| Sale Red | `#EF4444` | Promo callouts, sale tags |
| Success | `#00CE7C` | Same as Vivid |
| Warning | `#F59E0B` | Caution states |
| Error | `#EF4444` | Form errors |

---

## 2. Typography

**Brand typeface:** Cabin (Google Fonts) — used for all body and headings.
**Condensed variant:** Cabin Condensed — used for tight headers, signage, badges.
**Fallback stack:** `'Cabin', Arial, Helvetica, sans-serif`

**Weights in use:** 400 (regular), 500 (medium), 600 (semibold), 700 (bold).

Web import:
```css
@import url('https://fonts.googleapis.com/css2?family=Cabin:wght@400;500;600;700&family=Cabin+Condensed:wght@400;500;600;700&display=swap');
```

For print vendors who can't use Cabin, substitute **Open Sans** or **Lato** — never
Arial as a primary face on customer-facing print.

---

## 3. Logo Files

Web assets are served from `public/images/`. Reference them with the absolute
URL paths below (these resolve at the site root).

### Default + full logo (wordmark + hillscape symbol)

| Path | Use on |
|---|---|
| `/images/logo.png` | Default — headers, receipts |
| `/images/logo-color.png` | Color version (root) |
| `/images/brand/logo-color.png` | Brand variant — color full-wordmark |
| `/images/brand/logo-black.png` | Black on light backgrounds |
| `/images/brand/logo-white.png` | White on dark backgrounds |
| `/images/brand/logo-reverse.png` | Inverse — wordmark on color block |

### Symbol only (hillscape icon, no wordmark)

| Path | Use on |
|---|---|
| `/images/brand/symbol-color.png` | Just the wave mark, no text |
| `/images/brand/symbol-black.png` | Wave mark, black |
| `/images/brand/symbol-white.png` | Wave mark, white |
| `/images/brand/symbol-reverse.png` | Wave mark, inverse |

> **For high-resolution print (signage, vehicle wraps, large-format banners), request
> vector files (AI / EPS / SVG) from Creative Juice — the original designer.** The
> PNGs here are sized for web and small-format print only.

---

## 4. Logo Usage Rules

1. **Clear space** — keep a minimum padding equal to the height of the hillscape
   symbol on all four sides. Never crowd the logo.
2. **Minimum size** — full logo no smaller than 1.25" wide (print) or 120px wide
   (digital). Symbol alone no smaller than 24px.
3. **Do not** stretch, skew, rotate, recolor, add drop shadows, or place over
   busy photos without the white/reverse variant.
4. **Do not** re-typeset the wordmark in Cabin or any other font — always use the
   provided artwork.
5. On blue backgrounds, use `/images/brand/logo-reverse.png` (green wordmark) OR
   `/images/brand/logo-white.png` (all white). Never the color logo on blue.

---

## 5. Voice & Tone (short version)

- **Direct, practical, no fluff.** We sell materials to people who get dirty for a
  living — write like you respect their time.
- **No false claims.** Never say "free delivery," "same-day delivery," "lowest
  price," or "sitewide / entire order X% off" (delivery fees are excluded from
  promos).
- **Promos are not combinable** and never apply to delivery fees — say so when
  relevant.

---

## 6. Print Specifications (bag production reference)

### Blue bulk bag (printed 2 sides)
- Internal dimensions: 35" × 35" × 38"
- Material: Uncoated, 170 GSM
- Top: flap top · Bottom: solid with tunnel loops · Lift: 4 × 10' straps
- Lift label: SWL #3000 SF 5:1
- **Use `/images/brand/logo-white.png` or `/images/brand/logo-reverse.png`** centered on each side, 1" min clear space

### Clear bag
- Dimensions: 27" × 27" × 30"
- Tunnels & flap, clear material

---

## 7. Quick-Reference Color Swatches

```
Crisp        #0082CA  ████████  (Primary Blue)
Vivid        #00CE7C  ████████  (Primary Green)
Navy         #023F62  ████████
Expertise    #101820  ████████  (Black)
Sufficient   #AEB1B4  ████████  (Gray)
```

---

*Last updated: 2026-05-18*
