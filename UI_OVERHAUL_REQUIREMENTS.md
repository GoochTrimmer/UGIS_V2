# UGIS UI Overhaul — Requirements

Branch: `UI-Overhaul`. Goal: a drastically improved visual design and interaction quality, with **zero functional regression**. This document is the brief that design/build work (including skill-assisted passes) should work from — update it as decisions get made, rather than letting direction live only in chat history.

## Non-negotiables

- **Presentation-only.** No changes to hooks, mutations, data fetching, RLS, or business logic in this pass. Every interaction listed below must keep working exactly as it does today — this doc exists partly so nothing on this list gets quietly dropped during a redesign.
- **Both roles must keep working.** UGIS has two account types with materially different access — see "Roles" below. Any new component/pattern needs to work for both, not just the staff view (which is what's visible most often during design work).
- Stack stays React + Vite + Tailwind + TanStack Query + react-hook-form. (Open question below: new dependencies in-scope or not.)

## Roles

- **Staff** — full access to everything below.
- **Consignee** (stockist account) — scoped to their own items only. No Shopify tab, no Actionable's Shopify/store-credit sections (only their own incomplete-items list), no Consignees admin page, no cost-field visibility toggle (they can see/set their own cost), no "wipe all data", no bulk-approve on Brands, no reassigning an item to a different consignee. The header, nav, and every list already adapt based on role — the redesign needs to preserve that adaptation, not just redesign the staff view and hope consignee inherits it cleanly.

## Pages & what each must keep doing

| Page | Core interactions that must survive |
|---|---|
| **Login** | Email/password, error display. |
| **Inventory** (`/`) | Filterable/sortable table (status tabs, brand/consignee/search filters, sort by cost/price/flags), **collapsible multi-quantity batch rows** (expand to see individual units), bulk-select mode with shift-click range select, inline status change per row, Add Item, Edit, Delete, mobile card view as an alternate layout (not just a squeezed table). |
| **Add/Edit Item** (modal form) | ~20 conditional fields (consignment vs. store-owned vs. trade-in pricing, season logic, sale-details-on-sold, payment type + card fee), brand multi-select with inline "+ New brand", quantity field (new items only) + "add more units to an existing item", Shopify section (staff-only: push draft, link existing, unbind, reassign), trade-in store-credit issuance (History tab), full edit History + Status timeline per item. |
| **Brands** | Tree view (brand → sublines via `parent_id`), search, pending-review badge + Approve action for consignee-submitted brands, brand-request queue (typo flags from import), create/edit/delete. |
| **Consignees** (staff-only) | List + detail slide-over showing that consignee's items grouped by status, tag assignment (multi-tag + the special "Store" tag that can only belong to one consignee at a time, with a confirm-before-move guard), login provisioning (create/reset/revoke a consignee's account). |
| **Import/Export** | File upload → column mapping → review screen (new/update row counts, brand-typo resolution flow with suggested-match buttons, new-brand/new-consignee abbreviation assignment) → import with progress → results. Export to Excel. Template download. "Wipe all data" danger zone (staff-only). |
| **Shopify** (staff-only) | Bulk SKU match (scan → review → apply). |
| **Actionable** | Shopify discrepancies (reconciliation), store credit discrepancies + liability, auto-resolved feed, incomplete-items list (missing fields, priority-flagged in red). Consignee view is just the incomplete-items list, reworded. |
| **History/Logs** | Chronological feed grouped by day, type badges (Added/Imported/Bulk Update/Deleted/Reverted), revert action (single edits only), "by {email}" attribution (staff-only). |
| **Statistics** | Stat cards, multiple charts (stock value, earnings over time with period navigation, status breakdown pie, brand/consignee bar charts), brand/consignee filters. |

## Shared primitives (redesign these first — everything composes from them)

`src/components/ui/`: `Modal`, `Confirm`, `SlideOver`, `Spinner`, `StatusBadge`, `MultiSelect`
Plus the shared classes in `index.css`: `.btn` / `.btn-primary` / `.btn-ghost` / `.btn-danger`, `.input`, `.card`, `.label`.
Plus inventory-specific shared bits that appear in multiple places: `StatusMenu`, `ShopifyStatusDot`, `FilterBar`, `BulkActionsBar`.

## Current design tokens (Tailwind config + index.css)

- Palette: `surface-0` (`#0a0a0a`) through `surface-4` (`#2e2e2e`), plus `border` (`#2e2e2e`), `muted` (`#6b6b6b`), `subtle` (`#4a4a4a`). Dark-only, no theme switching today.
- Type: Inter (sans), JetBrains Mono (used for IDs, abbreviations, prices, timestamps).
- Layout: sidebar nav (desktop) / hamburger menu (mobile), card-based content, dense data tables.

## Open questions — need your input before design work starts

1. **Pain points.** What specifically bothers you about the current UI? (Too dense/sparse, visual hierarchy, color use, navigation, how it feels to use day-to-day, something else?)
2. **Direction/references.** Any sites, apps, or aesthetics you want this to move toward? Given what UGIS actually sells (CDG, Raf Simons, Margiela, Undercover — archive/avant-garde fashion), is leaning into that world's visual language (editorial, minimal, high-contrast) something you want, or should this read as a more neutral/generic admin tool?
3. **The skills you're planning to upload** — what do they contain/do? (A specific aesthetic to apply, a component methodology, something else?) This changes how I'd structure the next phase.
4. **New dependencies** — open to adding an icon set, animation library, or component primitives (e.g. Radix) if it meaningfully improves the result, or keep the dependency footprint as-is?
5. **Light mode** — stay dark-only (refine the one palette) or build both with a toggle? Real scope difference: every color decision needs two answers instead of one.
6. **Priority order** — which page matters most to get right first? (Inventory is the highest-traffic page for staff by a wide margin, but worth confirming.)
