import fs from 'node:fs';
import path from 'node:path';
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import PptxGenJS from 'pptxgenjs';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';

/**
 * Turns the writers' Markdown draft into the file the CEO asked for: Word, PowerPoint, PDF or Excel.
 * The writers always draft in Markdown; that draft is moved out of sight once the real file exists,
 * so the job folder holds what was asked for. Markdown stays only when Markdown is what was asked for.
 */

const CODE_RE = /\b(website|web ?site|landing page|web ?app|frontend|backend|code|script|component|program|software|api|repo|bug|function)\b/i;
const DOC_RE = /\b(documents?|docs?|reports?|write-?ups?|memos?|guides?|handbooks?|articles?|essays?|proposals?|briefs?|resumes?|cvs?|cover letters?|letters?|whitepapers?|white papers?|manuals?|policies|policy|sops?|plans?|summaries|summary|notes|minutes|case stud(y|ies)|ebooks?|newsletters?)\b/i;

/** Which file formats a request asks for, from its wording. A document with no format named is a Word file. */
export function wantedFormats(request = '') {
  const out = [];
  if (/\b(word|docx|ms word|microsoft word|word document|word file)\b/i.test(request)) out.push('docx');
  if (/\b(pptx?|powerpoint|power point|slides?|slide deck|deck|presentation|keynote)\b/i.test(request)) out.push('pptx');
  if (/\b(pdf|pdfs)\b/i.test(request)) out.push('pdf');
  if (/\b(excel|xlsx|xls|spreadsheet|sheet|workbook|csv)\b/i.test(request)) out.push('xlsx');
  if (/\b(markdown|\.md|md file)\b/i.test(request)) out.push('md');
  if (!out.length && DOC_RE.test(request) && !CODE_RE.test(request)) out.push('docx');
  return out;
}

/** Text lines and blocks from the Markdown, with light structure kept. */
export function parseMarkdown(md = '') {
  const blocks = [];
  let para = [];
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', text: para.join(' ') });
    para = [];
  };
  let table = null;
  for (const raw of String(md).split('\n')) {
    const line = raw.replace(/\s+$/, '');
    // Markdown tables become real tables in every format.
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
      if (!table) blocks.push((table = { type: 'table', rows: [] }));
      table.rows.push(line.trim().slice(1, -1).split('|').map((c) => clean(c.trim())));
      continue;
    }
    table = null;
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flush();
      blocks.push({ type: 'h', level: h[1].length, text: clean(h[2]) });
    } else if (/^\s*[-*]\s+/.test(line)) {
      flush();
      blocks.push({ type: 'li', text: clean(line.replace(/^\s*[-*]\s+/, '')) });
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      flush();
      blocks.push({ type: 'li', text: clean(line.replace(/^\s*\d+[.)]\s+/, '')) });
    } else if (!line.trim()) {
      flush();
    } else {
      para.push(clean(line.trim()));
    }
  }
  flush();
  return blocks;
}

function clean(s) {
  return String(s).replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
}

/** Markdown tables as rows of cells, for spreadsheets. */
export function parseTables(md = '') {
  const tables = [];
  let cur = null;
  for (const raw of String(md).split('\n')) {
    const line = raw.trim();
    if (/^\|.*\|$/.test(line)) {
      if (/^\|[\s:|-]+\|$/.test(line)) continue;
      cur ??= { title: '', rows: [] };
      cur.rows.push(line.slice(1, -1).split('|').map((c) => clean(c.trim())));
    } else {
      if (cur) tables.push(cur);
      cur = null;
      const h = line.match(/^#{1,4}\s+(.*)$/);
      if (h) tables.lastHeading = clean(h[1]);
    }
    if (cur && !cur.title) cur.title = tables.lastHeading || `Table ${tables.length + 1}`;
  }
  if (cur) tables.push(cur);
  return tables;
}

const FONT = '/System/Library/Fonts/Supplemental/Arial.ttf';
const FONT_BOLD = '/System/Library/Fonts/Supplemental/Arial Bold.ttf';
const FONT_WIDE = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf';

export function writePdf(md, file, title = 'Document') {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: title, Author: 'Mirage Labs' } });
    const out = fs.createWriteStream(file);
    doc.pipe(out);
    const has = (f) => fs.existsSync(f);
    const regular = has(FONT_WIDE) ? FONT_WIDE : has(FONT) ? FONT : 'Helvetica';
    const bold = has(FONT_BOLD) ? FONT_BOLD : regular === 'Helvetica' ? 'Helvetica-Bold' : regular;
    const blocks = parseMarkdown(md);
    if (!blocks.length) doc.font(bold).fontSize(20).text(title);
    for (const b of blocks) {
      if (b.type === 'h') {
        const size = b.level === 1 ? 22 : b.level === 2 ? 16 : 13;
        doc.moveDown(b.level === 1 ? 0 : 0.6).font(bold).fontSize(size).fillColor('#0f172a').text(b.text);
        doc.moveDown(0.3);
      } else if (b.type === 'table') {
        const cols = Math.max(...b.rows.map((r) => r.length));
        const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
        const colW = width / cols;
        b.rows.forEach((r, ri) => {
          const y = doc.y;
          const heights = Array.from({ length: cols }, (_, ci) => doc.font(ri === 0 ? bold : regular).fontSize(10).heightOfString(r[ci] ?? '', { width: colW - 8 }));
          const h = Math.max(...heights) + 8;
          if (y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
          const top = doc.y;
          if (ri === 0) doc.rect(doc.page.margins.left, top, width, h).fill('#e2e8f0');
          for (let ci = 0; ci < cols; ci++) doc.font(ri === 0 ? bold : regular).fontSize(10).fillColor('#0f172a').text(r[ci] ?? '', doc.page.margins.left + ci * colW + 4, top + 4, { width: colW - 8 });
          doc.moveTo(doc.page.margins.left, top + h).lineTo(doc.page.margins.left + width, top + h).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
          doc.x = doc.page.margins.left;
          doc.y = top + h;
        });
        doc.moveDown(0.8);
      } else if (b.type === 'li') {
        doc.font(regular).fontSize(11).fillColor('#1e293b').text(`•  ${b.text}`, { indent: 12, paragraphGap: 3 });
      } else {
        doc.font(regular).fontSize(11).fillColor('#1e293b').text(b.text, { paragraphGap: 8, lineGap: 2 });
      }
    }
    doc.end();
    out.on('finish', () => resolve(file));
    out.on('error', reject);
  });
}

/** One sheet per Markdown table. With no tables, the document's lines go in one column. */
export async function writeXlsx(md, file, title = 'Document') {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mirage Labs';
  const tables = parseTables(md);
  const used = new Set();
  const sheetName = (t) => {
    let n = (t || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').slice(0, 28).trim() || 'Sheet';
    for (let k = 2; used.has(n); k++) n = `${n.slice(0, 25)} ${k}`;
    used.add(n);
    return n;
  };
  if (tables.length) {
    for (const t of tables) {
      const ws = wb.addWorksheet(sheetName(t.title));
      t.rows.forEach((r) => ws.addRow(r.map((c) => (/^-?\$?[\d,]+(\.\d+)?%?$/.test(c) && !/^0\d/.test(c) ? Number(c.replace(/[$,%]/g, '')) : c))));
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      ws.columns.forEach((col) => {
        let w = 10;
        col.eachCell?.((cell) => (w = Math.max(w, Math.min(60, String(cell.value ?? '').length + 2))));
        col.width = w;
      });
    }
  } else {
    const ws = wb.addWorksheet(sheetName(title));
    for (const b of parseMarkdown(md)) ws.addRow([b.type === 'li' ? `• ${b.text}` : b.text]).font = b.type === 'h' ? { bold: true, size: b.level === 1 ? 14 : 12 } : {};
    ws.getColumn(1).width = 100;
  }
  await wb.xlsx.writeFile(file);
  return file;
}

export async function writeDocx(md, file, title = 'Document') {
  const blocks = parseMarkdown(md);
  const children = [];
  for (const b of blocks) {
    if (b.type === 'h') {
      const level = b.level === 1 ? HeadingLevel.TITLE : b.level === 2 ? HeadingLevel.HEADING_1 : b.level === 3 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3;
      children.push(new Paragraph({ heading: level, children: [new TextRun(b.text)], spacing: { before: 240, after: 120 } }));
    } else if (b.type === 'table') {
      const cols = Math.max(...b.rows.map((r) => r.length));
      children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: b.rows.map((r, ri) => new TableRow({
          tableHeader: ri === 0,
          children: Array.from({ length: cols }, (_, ci) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: r[ci] ?? '', bold: ri === 0 })] })] })),
        })),
      }));
      children.push(new Paragraph({ children: [], spacing: { after: 160 } }));
    } else if (b.type === 'li') {
      children.push(new Paragraph({ children: [new TextRun(b.text)], bullet: { level: 0 }, spacing: { after: 80 } }));
    } else {
      children.push(new Paragraph({ children: [new TextRun(b.text)], spacing: { after: 160 } }));
    }
  }
  if (!children.length) children.push(new Paragraph({ children: [new TextRun(title)] }));
  const doc = new Document({ creator: 'Mirage Labs', title, sections: [{ children }] });
  fs.writeFileSync(file, await Packer.toBuffer(doc));
  return file;
}

/** One slide per "## " heading (or per "---" divider). The first "# " is the title slide. */
/**
 * The deck's look, from an optional line in the draft:
 * <!-- theme dark=#1F1713 light=#F6EBDC accent=#E4572E heading="Georgia" body="Calibri" -->
 * Anything missing or malformed keeps the plain default.
 */
export function deckTheme(md = '') {
  const t = { dark: '0F172A', light: 'FFFFFF', accent: '6D8DFF', heading: 'Arial', body: 'Arial' };
  const m = String(md).match(/<!--\s*theme\b([\s\S]*?)-->/i);
  if (!m) return t;
  for (const [, k, v] of m[1].matchAll(/(\w+)\s*=\s*("[^"]*"|'[^']*'|\S+)/g)) {
    const val = v.replace(/^["']|["']$/g, '').trim();
    if (['dark', 'light', 'accent'].includes(k) && /^#?[0-9a-f]{6}$/i.test(val)) t[k] = val.replace('#', '').toUpperCase();
    if (['heading', 'body'].includes(k) && /^[\w .-]{2,40}$/.test(val)) t[k] = val;
  }
  return t;
}

export async function writePptx(md, file, title = 'Presentation') {
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_WIDE';
  pres.title = title;
  const theme = deckTheme(md);
  const blocks = parseMarkdown(String(md).replace(/<!--[\s\S]*?-->/g, ''));
  const h1 = blocks.find((b) => b.type === 'h' && b.level === 1);
  const slides = [];
  let cur = null;
  for (const b of blocks) {
    if (b.type === 'h' && b.level <= 2 && b !== h1) {
      cur = { title: b.text, lines: [] };
      slides.push(cur);
    } else if (b.type === 'h' && b.level >= 3) {
      cur ??= { title: '', lines: [] };
      if (cur) slides.push((cur = { title: b.text, lines: [] }));
    } else if (cur) {
      cur.lines.push(b);
    }
  }
  const bar = (slide, y) => slide.addShape(pres.ShapeType.rect, { x: 0.8, y, w: 1.6, h: 0.07, fill: { color: theme.accent }, line: { color: theme.accent } });
  const cover = pres.addSlide();
  cover.background = { color: theme.dark };
  cover.addText(h1?.text || title, { x: 0.8, y: 2.3, w: 11.7, h: 1.5, fontSize: 44, bold: true, color: theme.light, fontFace: theme.heading });
  bar(cover, 3.9);
  const firstPara = blocks.find((b) => b.type === 'p');
  if (firstPara) cover.addText(firstPara.text.slice(0, 180), { x: 0.8, y: 4.1, w: 11.7, h: 1, fontSize: 20, color: theme.accent, fontFace: theme.body });
  for (const s of slides) {
    const slide = pres.addSlide();
    slide.background = { color: theme.light };
    slide.addText(s.title, { x: 0.8, y: 0.4, w: 11.7, h: 0.9, fontSize: 32, bold: true, color: theme.dark, fontFace: theme.heading });
    bar(slide, 1.3);
    const table = s.lines.find((b) => b.type === 'table');
    const items = s.lines.filter((b) => b.type !== 'table').slice(0, 9).map((b) => ({ text: b.text.slice(0, 220), options: { bullet: b.type === 'li' ? true : false, breakLine: true } }));
    if (table) {
      const rows = table.rows.slice(0, 12).map((r, ri) => r.map((c) => ({ text: c, options: ri === 0 ? { bold: true, color: theme.light, fill: { color: theme.dark } } : {} })));
      slide.addTable(rows, { x: 0.8, y: items.length ? 3.6 : 1.6, w: 11.7, fontSize: 16, fontFace: theme.body, color: theme.dark, border: { type: 'solid', pt: 0.5, color: theme.accent } });
    }
    if (items.length) slide.addText(items, { x: 0.8, y: 1.6, w: 11.7, h: table ? 1.9 : 5.3, fontSize: 20, color: theme.dark, fontFace: theme.body, valign: 'top', paraSpaceAfter: 10 });
  }
  await pres.writeFile({ fileName: file });
  return file;
}

/**
 * Writes each requested format from the Markdown draft (or, when the writers saved none, from the
 * job's write-up), then moves the draft into .drafts/ so only the asked-for files are left.
 * Returns the file names it made. Throws if a requested file could not be made.
 */
export async function makeRequested({ workspace, request, draftName = 'DOCUMENT.md', title, fallback = '' }) {
  const formats = wantedFormats(request);
  if (!formats.length) return [];
  const draft = path.join(workspace, draftName);
  const md = fs.existsSync(draft) ? fs.readFileSync(draft, 'utf8') : String(fallback || '');
  if (!md.trim()) throw new Error('There was nothing written to turn into the file you asked for');
  const base = (title || path.basename(draftName, '.md') || 'Document').replace(/[^a-z0-9 _-]+/gi, '').trim().slice(0, 60) || 'Document';
  const made = [];
  for (const fmt of formats) {
    const name = `${base}.${fmt}`;
    const file = path.join(workspace, name);
    if (fmt === 'docx') await writeDocx(md, file, base);
    if (fmt === 'pptx') await writePptx(md, file, base);
    if (fmt === 'pdf') await writePdf(md, file, base);
    if (fmt === 'xlsx') await writeXlsx(md, file, base);
    if (fmt === 'md') fs.writeFileSync(file, md);
    made.push(name);
  }
  // The Markdown was only a working draft. Keep it out of the way unless Markdown was asked for.
  if (!formats.includes('md') && fs.existsSync(draft)) {
    fs.mkdirSync(path.join(workspace, '.drafts'), { recursive: true });
    fs.renameSync(draft, path.join(workspace, '.drafts', draftName));
  }
  return made;
}
