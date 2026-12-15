// Layout and content of the Items sheet, shared by the in-app template
// download, the inventory export, the importer, and
// scripts/generate-import-files.ts, so every account gets the same
// template. Building the actual (styled) workbook lives in
// importWorkbook.ts, loaded only when a file is downloaded.

// '*' marks the one required column: Item Name is all a new item needs.
// (ID is needed only to update an existing item.)
export const SHEET_COLUMNS = [
  { header: 'ID',              wch: 16 },
  { header: 'Item Name *',     wch: 40 },
  { header: 'Quantity',        wch: 9  },
  { header: 'Brand',           wch: 22 },
  { header: 'Size',            wch: 7  },
  { header: 'Season',          wch: 8  },
  { header: 'Status',          wch: 11 },
  { header: 'Added Date',      wch: 12 },
  { header: 'Sold Date',       wch: 12 },
  { header: 'Consignee',       wch: 18 },
  { header: 'Cost',            wch: 8  },
  { header: 'Take-back Price', wch: 14 },
  { header: 'Listed Price',    wch: 11 },
  { header: 'Sold Price',      wch: 10 },
  { header: 'Sale Channel',    wch: 12 },
  { header: 'Sale Geography',  wch: 14 },
  { header: 'Notes',           wch: 60 },
] as const

export type SheetHeader = (typeof SHEET_COLUMNS)[number]['header']
export type SheetRow = Partial<Record<SheetHeader, string | number>>

export const REQUIRED_HEADER: SheetHeader = 'Item Name *'
export const UPDATE_ONLY_HEADER: SheetHeader = 'ID'

// Rows whose ID cell says this are examples: the importer always skips them
// (and lists them in the preview), so they can be left in the sheet.
export const EXAMPLE_ID = 'EXAMPLE'

export function isExampleId(id: string | null | undefined): boolean {
  return (id ?? '').trim().toUpperCase() === EXAMPLE_ID
}


export const EXAMPLE_ROWS: SheetRow[] = [
  {
    'ID': EXAMPLE_ID, 'Item Name *': 'Plain White Tee',
    'Notes': 'Only Item Name is required. Every blank field can be filled in later in UGIS.',
  },
  {
    'ID': EXAMPLE_ID, 'Item Name *': 'AW03 Undercover Scab Jacket', 'Brand': 'Undercover', 'Size': 'L',
    'Season': 'AW03', 'Status': 'in_stock', 'Added Date': '2024-10-15', 'Cost': 1200, 'Listed Price': 2400,
    'Notes': 'Your own stock: fill in Cost (what was paid for it). Leave Consignee and Take-back Price blank. Added Date back-dates it.',
  },
  {
    'ID': EXAMPLE_ID, 'Item Name *': 'SS01 Helmut Lang Astro Parka', 'Brand': 'Helmut Lang', 'Size': 'M',
    'Season': 'SS01', 'Status': 'in_stock', 'Consignee': 'Example Consignee', 'Take-back Price': 900, 'Listed Price': 1600,
    'Notes': 'Consigned: fill in Take-back Price (what the consignee is paid when it sells). Leave Cost blank.',
  },
  {
    'ID': EXAMPLE_ID, 'Item Name *': 'Sterling Silver Signet Ring', 'Quantity': 6, 'Size': '9',
    'Status': 'in_stock', 'Cost': 80, 'Listed Price': 160,
    'Notes': 'Quantity 6 creates 6 identical items, each with its own ID. Blank Quantity = 1.',
  },
  {
    'ID': EXAMPLE_ID, 'Item Name *': 'AW05 Raf Simons Consumed Bomber', 'Brand': 'Raf Simons', 'Size': '48',
    'Season': 'AW05', 'Status': 'sold', 'Added Date': '2024-11-02', 'Sold Date': '2024-12-01',
    'Cost': 2800, 'Listed Price': 3400, 'Sold Price': 3200, 'Sale Channel': 'in_store', 'Sale Geography': 'local',
    'Notes': 'Already sold: add Sold Date, Sold Price, Sale Channel and Sale Geography. The sale shows in Statistics on its Sold Date.',
  },
  {
    'ID': EXAMPLE_ID, 'Item Name *': 'Undercover x Nike Gyakusou Jacket', 'Brand': 'Undercover, Nike', 'Size': 'XL',
    'Season': 'AW10',
    'Notes': 'Two brands: separate them with a comma. Blank Status = in_stock.',
  },
]

const TEMPLATE_INTRO =
  '• One row per item, under the coloured header row. The grey EXAMPLE rows show how it works: they are skipped on import, so leave them in or delete them. Typing your own item over one? Clear its ID cell too, or it will be skipped.'
const EXPORT_INTRO =
  '• This is an export: each row is an item already in UGIS, with its ID in the BLUE column. Edit any cells and import this file to update those items. To add new items, use the empty rows below with a blank ID.'

export const howToBody = (kind: 'template' | 'export') =>
  [kind === 'template' ? TEMPLATE_INTRO : EXPORT_INTRO, ...HOW_TO_REST].join('\n')

const HOW_TO_REST = [
  '• ORANGE column (Item Name) is required. It is the only field a new item needs. GREY columns are optional: blank cells are fine and can be filled in later in UGIS.',
  '• BLUE column (ID): leave blank for new items. To update an existing item, paste its ID and fill in only the fields you want to change.',
  '• Cost vs Take-back Price, fill in one, not both.   Cost = what was paid for an item you own outright.   Take-back Price = what the consignee is paid when their item sells.',
  '• Quantity: for several identical items (e.g. 6 of the same ring). Each one gets its own ID. Blank = 1. Ignored on rows that have an ID.',
  '• Added Date / Sold Date (optional): YYYY-MM-DD or DD/MM/YYYY. Blank Added Date = the day you import. Sold Date is for sold items; it sets when the sale shows in Statistics.',
  '• Consignee: leave blank (or put your own account name) for your own stock.   Prices: numbers only, no $ sign (120, not $120).',
  '• Season, Status, Sale Channel and Sale Geography values are listed on the Reference sheet.',
]

export const REFERENCE_ROWS: (string | number)[][] = [
  ['SEASON CODES'],
  ['Code', 'Meaning'],
  ['SS23', 'Spring / Summer 2023'],
  ['AW22', 'Autumn / Winter 2022'],
  ['R23',  'Resort 2023'],
  ['PF21', 'Pre-Fall 2021'],
  ['NA',   'No known season'],
  ['',     '(leave blank = no season)'],
  [],
  ['STATUS VALUES'],
  ['Value', 'Meaning'],
  ['in_stock',         'Default: item is available'],
  ['sold',             'Item has been sold'],
  ['reserved',         'Held for a buyer'],
  ['returned',         'Returned to the consignee'],
  ['on_rental',        'Out on loan / rental'],
  ['out_for_cleaning', 'At the cleaner'],
  ['archived',         'No longer active'],
  [],
  ['SALE CHANNEL'],
  ['Value', 'Meaning'],
  ['in_store',  'Sold in-store / walk-in'],
  ['website',   'Sold via your website'],
  ['grailed',   'Sold on Grailed'],
  ['carousell', 'Sold on Carousell'],
  ['instagram', 'Sold via Instagram DM'],
  ['other',     'Any other channel'],
  [],
  ['SALE GEOGRAPHY'],
  ['Value', 'Meaning'],
  ['local',    'Buyer is in Singapore'],
  ['overseas', 'Buyer is outside Singapore'],
  [],
  ['GENERAL NOTES'],
  ['Field', 'Format / Notes'],
  ['Item Name *',     'Required for new items. It is the only required field.'],
  ['ID',              'Leave blank for new items; paste an existing ID to update that item. EXAMPLE = example row, always skipped. An ID not found in UGIS is flagged and skipped.'],
  ['Quantity',        'New items only: how many identical units to create (e.g. 6 of the same ring). Each unit gets its own ID. Blank = 1. Ignored on rows with an ID.'],
  ['Cost',            'What was paid for an item you own outright. Leave blank for consigned items.'],
  ['Take-back Price', 'What the consignee is paid when their item sells. Leave blank for your own stock.'],
  ['Added Date',      'Optional. When the item was added: YYYY-MM-DD (2024-01-15), DD/MM/YYYY (15/01/2024) or 15 Jan 2024. Blank = the day you import. Cannot be in the future.'],
  ['Sold Date',       'Optional, sold items only. When it sold; Statistics counts the sale on this date. Blank Status + a Sold Date = sold. Blank Added Date + a Sold Date = added the same day. Must be on or after the Added Date.'],
  ['Dates on rows with an ID', 'Changes an existing item’s Added / Sold Date (same as editing them in its History tab).'],
  ['Cost / Prices',   'Numbers only, no $ symbol (e.g. 120 not $120)'],
  ['Brand',           'Separate multiple brands with a comma (e.g. Undercover, Nike)'],
  ['Consignee',       'Leave blank (or put your own account name) for your own stock: fill in Cost, leave Take-back Price empty. Any other name = consigned: fill in Take-back Price, leave Cost empty. New names get a new consignee profile; close matches are flagged as possible typos.'],
  ['Status / Channel / Geography', 'Use the raw values above (e.g. in_stock). Human-readable labels (e.g. In Stock) are also accepted.'],
]
