# NSTC Admin

The interface language of the **National Sports Training Centre (មជ្ឈមណ្ឌលជាតិហ្វឹកហ្វឺនកីឡា)** administration system, built for the Ministry of Education, Youth and Sport (MoEYS). It modernises the existing administrator dashboard but keeps the institutional identity people already know: the flag-band app bar, the NSTC crest, the light-blue sidebar, and Khmer-first text.

> Built from screenshots of the current admin dashboard and sign-in page, plus the NSTC crest and flag-band PNGs. Colour values were sampled from those files. Where the original failed contrast (white text on the light-blue sidebar, 1.9:1), the system keeps the colour and changes the ink.

## Content fundamentals

- **Khmer first, English second.** Every label exists in both languages. Khmer is the default (`km`). English is a full alternative, not a tooltip.
- **Plain administrative voice.** Name the record and the action: "បង្កើតអ្នកប្រើប្រាស់ / Create user", "Deactivate account". Don't use marketing words or exclamation marks.
- **Confirm consequences, not intent.** A dialog says what will happen: "This account will no longer be able to sign in. You can reactivate it later." The destructive button repeats the verb ("Deactivate"), never "OK".
- **Numbers are data.** Statistics use tabular numerals and Arabic digits in both languages, so tables line up and exports stay machine-readable.
- **Dates** are shown as `DD/MM/YYYY` in Asia/Phnom_Penh time. Times use 24 hours.

## Visual foundations

### Colour

| Role | Tokens | Rule |
| --- | --- | --- |
| Identity | `flag-blue`, `flag-red`, `header-indigo`, `crest-red` | Only on the app bar, the public header and the Khmer display heading. Never as large content fills. |
| Action | `action`, `action-hover`, `link` | One primary button per view. Links and clickable names in tables use `link`. |
| Structure | `sidebar`, `sidebar-active`, `sidebar-ink`, `surface-page`, `surface-card`, `surface-subtle`, `panel-dark`, `border`, `border-strong` | White cards on a light-grey page. Navigation text is always `sidebar-ink`. |
| Status | `success`, `warning`, `danger`, `info`, each with a `-soft` background | Status is a pill (soft background plus strong text), never colour alone: always add a word. |
| Data | `chart-male`, `chart-female`, `chart-coach`, `chart-intern` | Kept from the original Chart.js series so people's reading of the charts carries over. |
| Calendar | `event-general`, `event-competition`, `event-training`, `event-meeting` | One per event category. White text on each is at least 4.5:1. |

### Type

- **Kantumruy Pro** (`--font-sans`) for the whole interface. It covers Khmer and Latin in one family, so mixed lines don't jump in height.
- **Moul** (`--font-display`) only for Khmer institutional titles: the centre name and the system title. Never use it for English or for body text.
- Khmer needs vertical room for stacked consonants (subscripts), so body text uses a 24px line on 14px type. Don't tighten it.

### Layout

- App bar `topbar-height` 60px: 14px blue, 32px red, 14px blue. The crest sits on a white disc at the top left, above the sidebar column.
- Sidebar `sidebar-width` 248px on desktop. Below 960px it becomes an off-canvas drawer opened from the menu button in the app bar.
- Content on `surface-page` with `space-6` padding. Panels and cards use `radius-md`, a `border` hairline and `shadow-card`.
- Grids use `space-4` gutters. Statistic cards flow at a minimum of 190px each.

### Motion and feedback

- Loading: a skeleton for first loads, a `nstc-spinner` inside the button for actions.
- Every write shows a toast (success or error). Every destructive action needs a confirmation dialog.
- Empty tables show an empty state with a next step ("No users match these filters. Clear filters").

## Iconography

Line icons from **Lucide** (ISC licence) at a 2px stroke, 16px in buttons and 18px in navigation. Icons always sit next to a text label, except the app-bar icon buttons, which carry an `aria-label` and a tooltip. Don't use the football icons from the original statistic cards for non-football data; use `Users`, `UserRound`, `Building2`, `ShieldCheck`, `CalendarDays`, `FileBadge`.

## Logos

`assets/Logos/nstc-logo.png` is the NSTC crest. Always place it on white (a disc in the app bar, or directly on the white sign-in page). Never recolour or crop it. `flag-band.png` is the reference for the app-bar stripes, which are drawn in CSS from `flag-blue` and `flag-red`.

## Using it

Load `tokens.css`, then `components/bundle.css`, and put the class `nstc` on the app root. Components are plain CSS classes (`nstc-btn`, `nstc-panel`, `nstc-table`…), so they work in the React admin app or in server-rendered print views.
