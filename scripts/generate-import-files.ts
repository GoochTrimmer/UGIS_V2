// Regenerates the two xlsx files in the project root from the same template
// module the app uses (src/lib/importTemplate.ts), so they can't drift.
// Run with: node scripts/generate-import-files.ts   (Node 22.6+)
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import type { SheetRow } from '../src/lib/importTemplate.ts'
import { buildTemplateWorkbook, buildDataWorkbook, saveWorkbook } from '../src/lib/importWorkbook.ts'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..')

// Real (non-example) rows for testing an import end to end: seeded and new
// brands, a consigned item, a sold item, and two multi-quantity rows.
const TEST_ROWS: SheetRow[] = [
  { 'Item Name *': 'AW11 Undercover "Scab" Motorcycle Jacket', 'Brand': 'Undercover', 'Size': 'L', 'Season': 'AW11', 'Status': 'in_stock', 'Cost': 1200, 'Listed Price': 2400, 'Notes': 'Light wear on collar' },
  { 'Item Name *': 'SS01 Helmut Lang Astro Parka', 'Brand': 'Helmut Lang', 'Size': 'M', 'Season': 'SS01', 'Added Date': '15/10/2024', 'Cost': 950, 'Listed Price': 1600 },
  { 'Item Name *': 'AW05 Raf Simons Consumed Bomber', 'Brand': 'Raf Simons', 'Size': '48', 'Season': 'AW05', 'Status': 'sold', 'Added Date': '2024-11-02', 'Sold Date': '2024-12-01', 'Cost': 2800, 'Listed Price': 3400, 'Sold Price': 3200, 'Sale Channel': 'in_store', 'Sale Geography': 'overseas', 'Notes': 'Sold to client, Tokyo' },
  { 'Item Name *': 'SS18 CDG Homme Plus Tuxedo Blazer', 'Brand': 'Comme des Garçons Homme Plus', 'Size': 'S', 'Season': 'SS18', 'Status': 'reserved', 'Consignee': 'Acme Store', 'Take-back Price': 900, 'Listed Price': 1200 },
  { 'Item Name *': 'AW10 Undercover x Nike Gyakusou Jacket', 'Brand': 'Undercover, Nike', 'Size': 'XL', 'Season': 'AW10', 'Cost': 480, 'Listed Price': 900, 'Notes': 'Nike collab capsule' },
  { 'Item Name *': 'Resort 22 Yohji Yamamoto Pleated Trousers', 'Brand': 'Yohji Yamamoto', 'Size': '3', 'Season': 'R22', 'Cost': 720, 'Listed Price': 1100 },
  { 'Item Name *': 'Pre-Fall 20 Maison Margiela Tabi Boots', 'Brand': 'Maison Margiela', 'Size': '42', 'Season': 'PF20', 'Consignee': 'Acme Store', 'Take-back Price': 1400, 'Listed Price': 1900, 'Notes': 'EU 42 / UK 8' },
  { 'Item Name *': 'AW22 Acne Studios Mohair Cardigan', 'Brand': 'Acne Studios', 'Size': 'S', 'Season': 'AW22', 'Consignee': 'Oji Shop', 'Take-back Price': 500, 'Listed Price': 680, 'Notes': 'New brand: will be created' },
  { 'Item Name *': 'SS23 Stone Island Nylon Shell Jacket', 'Brand': 'Stone Island', 'Size': 'L', 'Season': 'SS23', 'Cost': 550, 'Listed Price': 820 },
  { 'Item Name *': 'Helmut Lang Archive Painter Jeans', 'Brand': 'Helmut Lang', 'Size': '32' },
  { 'Item Name *': 'Sterling Silver Signet Ring', 'Quantity': 6, 'Size': '9', 'Cost': 80, 'Listed Price': 160, 'Notes': 'Quantity test: creates 6 units' },
  { 'Item Name *': 'Logo Tote Bag', 'Quantity': 3, 'Brand': 'Acne Studios', 'Season': 'SS23', 'Consignee': 'Acme Store', 'Take-back Price': 40, 'Listed Price': 90, 'Notes': 'Quantity test: creates 3 units' },
]

saveWorkbook(buildTemplateWorkbook(), join(OUT, 'UGIS Import Template.xlsx'))
console.log('✓ Created: UGIS Import Template.xlsx')
saveWorkbook(buildDataWorkbook(TEST_ROWS), join(OUT, 'UGIS Test Import.xlsx'))
console.log('✓ Created: UGIS Test Import.xlsx')
