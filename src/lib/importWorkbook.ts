// Builds the styled template / export workbooks. Uses xlsx-js-style (a fork
// of the same SheetJS library that can write colours and borders); reading
// files stays on plain 'xlsx'. Import.tsx loads this module only when a file
// is downloaded, so it isn't part of the normal page load.
import XLSX from 'xlsx-js-style'
import type { WorkBook, WorkSheet, CellObject } from 'xlsx-js-style'
import {
  SHEET_COLUMNS, EXAMPLE_ROWS, howToBody, REFERENCE_ROWS,
  REQUIRED_HEADER, UPDATE_ONLY_HEADER, type SheetHeader, type SheetRow,
} from './importTemplate.ts'  // .ts so Node can run scripts/generate-import-files.ts directly

// ── Palette ─────────────────────────────────────────────────────────────────
const ORANGE = 'EA580C', ORANGE_LIGHT = 'FFEDD5', ORANGE_PALE = 'FFF7ED'
const BLUE = '2563EB',   BLUE_LIGHT = 'DBEAFE',   BLUE_PALE = 'EFF6FF'
const GREY = '4B5563',   GREY_LIGHT = 'E5E7EB'
const EXAMPLE_FILL = 'F3F4F6', EXAMPLE_TEXT = '6B7280'
const BOX_FILL = 'FFFBEB', BOX_BORDER = 'F59E0B', TITLE_FILL = '1F2937'
const WHITE = 'FFFFFF', LINE = 'D1D5DB'

type Style = Record<string, unknown>
const thin = (rgb: string) => ({ style: 'thin', color: { rgb } })
const box = (rgb: string) => ({ top: thin(rgb), bottom: thin(rgb), left: thin(rgb), right: thin(rgb) })
const fill = (rgb: string) => ({ patternType: 'solid', fgColor: { rgb } })

const headerFill = (h: SheetHeader) => (h === REQUIRED_HEADER ? ORANGE : h === UPDATE_ONLY_HEADER ? BLUE : GREY)
const columnTint = (h: SheetHeader) => (h === REQUIRED_HEADER ? ORANGE_PALE : h === UPDATE_ONLY_HEADER ? BLUE_PALE : null)

const HEADER_STYLE = (h: SheetHeader): Style => ({
  font: { bold: true, color: { rgb: WHITE } },
  fill: fill(headerFill(h)),
  alignment: { vertical: 'center', horizontal: 'center' },
  border: box(WHITE),
})

// ── Sheet helpers ───────────────────────────────────────────────────────────
function put(ws: WorkSheet, r: number, c: number, v: string | number, s?: Style) {
  const cell: CellObject = typeof v === 'number' ? { t: 'n', v } : { t: 's', v }
  if (s) (cell as CellObject & { s: Style }).s = s
  ws[XLSX.utils.encode_cell({ r, c })] = cell
}

// Style every cell of a merged block (borders only render on cells that
// carry them), with the value in the top-left one.
function mergeBlock(ws: WorkSheet, r1: number, c1: number, r2: number, c2: number, v: string, s: Style) {
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) put(ws, r, c, r === r1 && c === c1 ? v : '', s)
  ;(ws['!merges'] ??= []).push({ s: { r: r1, c: c1 }, e: { r: r2, c: c2 } })
}

const LAST_COL = SHEET_COLUMNS.length - 1
const headers = SHEET_COLUMNS.map(c => c.header)

function writeHeaderAndRows(ws: WorkSheet, headerRow: number, rows: SheetRow[], rowStyle: (h: SheetHeader) => Style | undefined) {
  headers.forEach((h, c) => put(ws, headerRow, c, h, HEADER_STYLE(h)))
  rows.forEach((row, i) => headers.forEach((h, c) => {
    const v = row[h]
    const s = rowStyle(h)
    if (v !== undefined && v !== '') put(ws, headerRow + 1 + i, c, v, s)
    else if (s) put(ws, headerRow + 1 + i, c, '', s)
  }))
}

function finish(ws: WorkSheet, lastRow: number) {
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRow, c: LAST_COL } })
  ws['!cols'] = SHEET_COLUMNS.map(c => ({ wch: c.wch }))
}

// ── How-to box (top of the template) ────────────────────────────────────────
// Rows 1..BOX_ROWS: title bar, merged instructions, colour key, blank spacer.
// The importer finds the real header row on its own, so these rows can be
// deleted (or left) without affecting the import.
const BODY_ROWS = 9
const KEY_ROW = 1 + BODY_ROWS        // 0-based
const HEADER_ROW = KEY_ROW + 2       // one blank spacer row in between
const BOX_ROWS = HEADER_ROW          // = rows 1..BOX_ROWS in Excel numbering

function writeHowToBox(ws: WorkSheet, kind: 'template' | 'export') {
  mergeBlock(ws, 0, 0, 0, LAST_COL,
    `${kind === 'export' ? 'UGIS EXPORT' : 'HOW TO USE THIS SHEET'}  ·  Once you've read this, you can delete rows 1–${BOX_ROWS} (they're ignored on import either way)`,
    {
      font: { bold: true, sz: 13, color: { rgb: WHITE } },
      fill: fill(TITLE_FILL),
      alignment: { vertical: 'center', horizontal: 'left', indent: 1 },
      border: box(TITLE_FILL),
    })
  mergeBlock(ws, 1, 0, BODY_ROWS, LAST_COL, howToBody(kind), {
    font: { sz: 11, color: { rgb: '1F2937' } },
    fill: fill(BOX_FILL),
    alignment: { vertical: 'top', horizontal: 'left', wrapText: true, indent: 1 },
    border: box(BOX_BORDER),
  })

  // Colour key, lined up over the columns it describes.
  const key = (c1: number, c2: number, text: string, bg: string, fg: string, italic = false) =>
    mergeBlock(ws, KEY_ROW, c1, KEY_ROW, c2, text, {
      font: { bold: !italic, italic, color: { rgb: fg } },
      fill: fill(bg),
      alignment: { vertical: 'center', horizontal: 'center' },
      border: box(LINE),
    })
  key(0, 0, 'Only for updates', BLUE_LIGHT, BLUE)
  key(1, 1, 'Required', ORANGE_LIGHT, ORANGE)
  key(2, 4, 'Optional', GREY_LIGHT, GREY)
  if (kind === 'template') key(5, 7, 'Example row (skipped)', EXAMPLE_FILL, EXAMPLE_TEXT, true)

  ws['!rows'] = [
    { hpt: 26 },
    ...Array.from({ length: BODY_ROWS }, () => ({ hpt: 18 })),
    { hpt: 20 }, // key
    { hpt: 10 }, // spacer
    { hpt: 22 }, // header
  ]
}

// ── Workbooks ───────────────────────────────────────────────────────────────
const EXAMPLE_STYLE = (h: SheetHeader): Style => ({
  font: { italic: true, bold: h === 'ID', color: { rgb: EXAMPLE_TEXT } },
  fill: fill(EXAMPLE_FILL),
  border: box(LINE),
})

// Blank rows below the examples, tinted so the required / update-only
// columns stay obvious while filling in.
const ENTRY_ROWS = 200
const ENTRY_STYLE = (h: SheetHeader): Style | undefined => {
  const tint = columnTint(h)
  return tint ? { fill: fill(tint), border: box(LINE) } : undefined
}

function referenceSheet(): WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet(REFERENCE_ROWS)
  REFERENCE_ROWS.forEach((row, r) => {
    if (row.length === 1) {
      put(ws, r, 0, row[0], { font: { bold: true, sz: 12, color: { rgb: TITLE_FILL } } })
    } else if (r > 0 && REFERENCE_ROWS[r - 1].length === 1) {
      row.forEach((v, c) => put(ws, r, c, v, { font: { bold: true, color: { rgb: WHITE } }, fill: fill(GREY) }))
    }
  })
  ws['!cols'] = [{ wch: 28 }, { wch: 90 }]
  return ws
}

function workbook(items: WorkSheet): WorkBook {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, items, 'Items')
  XLSX.utils.book_append_sheet(wb, referenceSheet(), 'Reference')
  return wb
}

function tintedEntryRows(ws: WorkSheet, from: number, count: number) {
  for (let r = from; r < from + count; r++) {
    headers.forEach((h, c) => { const s = ENTRY_STYLE(h); if (s) put(ws, r, c, '', s) })
  }
}

// The downloadable template: how-to box, coloured headers, example rows,
// tinted entry rows.
export function buildTemplateWorkbook(): WorkBook {
  const ws: WorkSheet = {}
  writeHowToBox(ws, 'template')
  writeHeaderAndRows(ws, HEADER_ROW, EXAMPLE_ROWS, EXAMPLE_STYLE)
  const firstEntry = HEADER_ROW + 1 + EXAMPLE_ROWS.length
  tintedEntryRows(ws, firstEntry, ENTRY_ROWS)
  finish(ws, firstEntry + ENTRY_ROWS - 1)
  return workbook(ws)
}

// Inventory export / test files: the template's look (how-to box, colour
// key, coloured header, tinted ID / Item Name columns) with real rows in
// place of the examples, plus empty tinted rows for adding new items.
const EXPORT_ENTRY_ROWS = 50
export function buildDataWorkbook(rows: SheetRow[]): WorkBook {
  const ws: WorkSheet = {}
  writeHowToBox(ws, 'export')
  writeHeaderAndRows(ws, HEADER_ROW, rows, ENTRY_STYLE)
  const firstEntry = HEADER_ROW + 1 + rows.length
  tintedEntryRows(ws, firstEntry, EXPORT_ENTRY_ROWS)
  finish(ws, firstEntry + EXPORT_ENTRY_ROWS - 1)
  return workbook(ws)
}

export function saveWorkbook(wb: WorkBook, filename: string) {
  XLSX.writeFile(wb, filename)
}
