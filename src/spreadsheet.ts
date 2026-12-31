// Reads the sheets of an Excel (.xlsx) or CSV file in the browser, as rows of text, for the staff, price list and Dingg imports. No library:
// an .xlsx file is a zip of XML parts, unpacked here with the browser's own DecompressionStream.

export interface Sheet { name: string; rows: string[][] }

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The files inside a zip, by path. Only the parts asked for are unpacked. */
async function unzip(buf: ArrayBuffer, wanted: (path: string) => boolean): Promise<Map<string, string>> {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let end = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('This is not an Excel (.xlsx) file.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const text = new TextDecoder();
  const files = new Map<string, string>();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('This Excel file looks damaged.');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const skip = nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const path = text.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + skip;
    if (!wanted(path)) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error('This Excel file uses a format that can’t be read here. Save it again from Excel.');
    files.set(path, text.decode(method === 8 ? await inflate(raw) : raw));
  }
  return files;
}

const xml = (source: string | undefined) => new DOMParser().parseFromString(source ?? '<x/>', 'application/xml');
const byTag = (node: Document | Element, tag: string) => Array.from(node.getElementsByTagNameNS('*', tag));

/** "C7" → 2 (the column, from zero). */
function column(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

async function readXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  const files = await unzip(buf, (p) => p.startsWith('xl/') && /\.(xml|rels)$/.test(p));
  const shared = byTag(xml(files.get('xl/sharedStrings.xml')), 'si').map((si) => byTag(si, 't').map((t) => t.textContent ?? '').join(''));
  const targets = new Map(byTag(xml(files.get('xl/_rels/workbook.xml.rels')), 'Relationship')
    .map((r) => [r.getAttribute('Id'), r.getAttribute('Target') ?? ''] as const));
  return byTag(xml(files.get('xl/workbook.xml')), 'sheet').map((s) => {
    const rel = s.getAttribute('r:id') ?? s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = (targets.get(rel) ?? '').replace(/^\/?(xl\/)?/, '');
    const rows = byTag(xml(files.get(`xl/${target}`)), 'row').map((row) => {
      const cells: string[] = [];
      for (const c of byTag(row, 'c')) {
        const type = c.getAttribute('t');
        const value = type === 'inlineStr' ? byTag(c, 't').map((t) => t.textContent ?? '').join('') : byTag(c, 'v')[0]?.textContent ?? '';
        cells[column(c.getAttribute('r') ?? 'A')] = (type === 's' ? shared[Number(value)] ?? '' : value).trim();
      }
      return Array.from(cells, (v) => v ?? '');
    }).filter((r) => r.some(Boolean));
    return { name: s.getAttribute('name') ?? 'Sheet', rows };
  });
}

/** Comma-, tab- or semicolon-separated text with quoted fields. */
function readCsv(source: string): string[][] {
  const first = source.split('\n')[0];
  const sep = [',', '\t', ';'].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

/** Reads by what is in the file, not its ending: exports are often named .xls or .csv when they are really something else. */
export async function readSpreadsheet(file: File): Promise<Sheet[]> {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 1024));
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);
  if (!buf.byteLength) throw new Error('That file is empty.');
  if (starts(0x50, 0x4b)) {
    const sheets = await readXlsx(buf);
    if (!sheets.length) throw new Error('That is not an Excel workbook. From Numbers, Google Sheets or LibreOffice, export it as Excel (.xlsx) or CSV, then choose it again.');
    return sheets;
  }
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) throw new Error('That is an older Excel file (.xls) or has a password. Save it as an Excel Workbook (.xlsx) without a password, or as CSV, then choose it again.');
  if (starts(0x25, 0x50, 0x44, 0x46)) throw new Error('A PDF can’t be read here. Choose the Excel or CSV file it was made from.');
  if (head.includes(0)) throw new Error('That kind of file can’t be read here. Choose an Excel (.xlsx) or CSV file.');
  const source = new TextDecoder().decode(buf);
  if (source.trimStart().startsWith('<')) throw new Error('That file is a web page saved as a spreadsheet. Open it in Excel, save it as an Excel Workbook (.xlsx), then choose it again.');
  return [{ name: file.name.replace(/\.[^.]+$/, ''), rows: readCsv(source) }];
}
