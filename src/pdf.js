// PDF building blocks shared by the browser app and the tests. Runs in browsers and Node.
import { PDFDocument, degrees } from 'pdf-lib';
import { zipSync } from 'fflate';

/** @typedef {{ kind: 'pdf', name: string, bytes: Uint8Array } | { kind: 'image', name: string, bytes: Uint8Array, type: 'image/png' | 'image/jpeg' }} Source */
/** @typedef {{ src: number, index: number, rotation: number }} PageRef */

export const PAGE_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

/**
 * Parses page ranges like "1-3, 5, 8-" into 0-based page indices, in the order written.
 * "all" or "" selects every page. Throws a readable Error on bad input.
 */
export function parseRanges(text, pageCount) {
  const t = String(text ?? '').trim().toLowerCase();
  if (t === '' || t === 'all') return Array.from({ length: pageCount }, (_, i) => i);
  const out = [];
  for (const raw of t.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)(?:(-)(\d*))?$/.exec(raw);
    if (!m || (m[1] === '' && (!m[2] || m[3] === ''))) throw new Error(`"${raw}" is not a page or range`);
    const from = m[1] === '' ? 1 : Number(m[1]);
    const to = m[2] ? (m[3] === '' ? pageCount : Number(m[3])) : from;
    if (from < 1 || to < 1) throw new Error(`pages start at 1, got "${raw}"`);
    if (from > pageCount || to > pageCount) throw new Error(`"${raw}" is past the last page (${pageCount})`);
    const step = from <= to ? 1 : -1;
    for (let p = from; step > 0 ? p <= to : p >= to; p += step) out.push(p - 1);
  }
  return out;
}

/** Normalises any angle to 0, 90, 180 or 270. */
export const normRotation = (deg) => (((Math.round(deg / 90) * 90) % 360) + 360) % 360;

export function sniffImage(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  return null;
}

export const isPdf = (bytes) => bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF

/** Opens a PDF and returns its page count. Password-protected files get a clear error. */
export async function pageCount(bytes) {
  const doc = await load(bytes);
  return doc.getPageCount();
}

async function load(bytes) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(String(e?.message))) throw new Error('This PDF is password-protected. Remove the password first.');
    throw new Error(`Not a readable PDF (${e?.message ?? e})`);
  }
}

/**
 * Builds one PDF from pages of several sources, in the given order, with extra rotation.
 * Images become one page each: either their own size (`pageSize: 'image'`) or fitted with a
 * margin onto A4 / Letter, turned landscape when the picture is wide.
 * @param {Source[]} sources
 * @param {PageRef[]} pages
 * @param {{ pageSize?: 'image' | 'a4' | 'letter', margin?: number, title?: string }} [opts]
 */
export async function buildPdf(sources, pages, opts = {}) {
  if (!pages.length) throw new Error('No pages selected');
  const out = await PDFDocument.create();
  if (opts.title) out.setTitle(opts.title);
  out.setProducer('pdf-desk');
  out.setCreator('pdf-desk');
  const loaded = new Map();
  for (const ref of pages) {
    const s = sources[ref.src];
    if (!s) throw new Error(`Unknown source ${ref.src}`);
    if (s.kind === 'pdf') {
      if (!loaded.has(ref.src)) loaded.set(ref.src, await load(s.bytes));
      const doc = loaded.get(ref.src);
      if (ref.index < 0 || ref.index >= doc.getPageCount()) throw new Error(`${s.name} has no page ${ref.index + 1}`);
      const [page] = await out.copyPages(doc, [ref.index]);
      page.setRotation(degrees(normRotation(page.getRotation().angle + (ref.rotation || 0))));
      out.addPage(page);
    } else {
      const type = s.type ?? sniffImage(s.bytes);
      const img = type === 'image/png' ? await out.embedPng(s.bytes) : await out.embedJpg(s.bytes);
      const size = opts.pageSize ?? 'a4';
      let w, h;
      if (size === 'image') {
        [w, h] = [img.width, img.height];
      } else {
        [w, h] = PAGE_SIZES[size] ?? PAGE_SIZES.a4;
        if (img.width > img.height) [w, h] = [h, w];
      }
      const page = out.addPage([w, h]);
      const margin = size === 'image' ? 0 : (opts.margin ?? 24);
      const scale = Math.min((w - 2 * margin) / img.width, (h - 2 * margin) / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      page.drawImage(img, { x: (w - dw) / 2, y: (h - dh) / 2, width: dw, height: dh });
      page.setRotation(degrees(normRotation(ref.rotation || 0)));
    }
  }
  return out.save({ useObjectStreams: true });
}

/** One PDF per page, zipped. Names are "<base>-p<NN>.pdf". */
export async function splitToZip(sources, pages, baseName = 'pages') {
  const files = {};
  const pad = String(pages.length).length;
  for (let i = 0; i < pages.length; i++) {
    files[`${safeName(baseName)}-p${String(i + 1).padStart(pad, '0')}.pdf`] = await buildPdf(sources, [pages[i]]);
  }
  return zipSync(files, { level: 0 }); // PDFs are already compressed
}

export function safeName(name) {
  const base = String(name || 'document').replace(/\.[^.]+$/, '');
  return base.replace(/[^\p{L}\p{N}._ -]+/gu, '_').trim().slice(0, 80) || 'document';
}

/** Splits every `n` pages into separate documents: [[0,1],[2,3],...]. */
export function chunk(pages, n) {
  const size = Math.max(1, Math.floor(n));
  const out = [];
  for (let i = 0; i < pages.length; i += size) out.push(pages.slice(i, i + size));
  return out;
}
