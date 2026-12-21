import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { unzipSync } from 'fflate';
import { deflateSync } from 'node:zlib';
import { buildPdf, chunk, isPdf, normRotation, pageCount, parseRanges, safeName, sniffImage, splitToZip } from '../src/pdf.js';

// A PDF whose pages say "A1", "A2"... so we can check order after merging.
async function makePdf(label, n, size = [300, 400]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) doc.addPage(size).drawText(`${label}${i}`, { x: 20, y: 20, font, size: 12 });
  return doc.save();
}

// Real PNG files built in memory (RGBA, one filter byte per row).
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function makePng(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 4 + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const PNG_1x1 = makePng(1, 1);
const PNG_2x1 = makePng(2, 1);

test('parses page ranges', () => {
  assert.deepEqual(parseRanges('', 3), [0, 1, 2]);
  assert.deepEqual(parseRanges('all', 2), [0, 1]);
  assert.deepEqual(parseRanges('1-3, 5', 6), [0, 1, 2, 4]);
  assert.deepEqual(parseRanges('4-', 6), [3, 4, 5]);
  assert.deepEqual(parseRanges('-2', 6), [0, 1]);
  assert.deepEqual(parseRanges('3-1', 6), [2, 1, 0]);
  assert.deepEqual(parseRanges('2 2', 6), [1, 1]);
  assert.throws(() => parseRanges('0', 6), /start at 1/);
  assert.throws(() => parseRanges('7', 6), /past the last page \(6\)/);
  assert.throws(() => parseRanges('a-b', 6), /not a page/);
  assert.throws(() => parseRanges('-', 6), /not a page/);
});

test('small helpers', () => {
  assert.equal(normRotation(-90), 270);
  assert.equal(normRotation(450), 90);
  assert.equal(normRotation(89), 90);
  assert.equal(sniffImage(PNG_1x1), 'image/png');
  assert.equal(sniffImage(Uint8Array.of(0xff, 0xd8, 0xff)), 'image/jpeg');
  assert.equal(sniffImage(Uint8Array.of(1, 2, 3, 4)), null);
  assert.equal(safeName('My report (final).pdf'), 'My report _final_');
  assert.equal(safeName('Çalışma.pdf'), 'Çalışma');
  assert.equal(safeName(''), 'document');
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test('merges PDFs in the chosen order with rotation', async () => {
  const a = await makePdf('A', 3);
  const b = await makePdf('B', 2, [500, 300]);
  assert.ok(isPdf(a));
  const sources = [
    { kind: 'pdf', name: 'a.pdf', bytes: a },
    { kind: 'pdf', name: 'b.pdf', bytes: b },
  ];
  const out = await buildPdf(sources, [
    { src: 1, index: 1, rotation: 0 },
    { src: 0, index: 0, rotation: 90 },
    { src: 0, index: 2, rotation: -90 },
  ], { title: 'Merged' });
  const doc = await PDFDocument.load(out);
  assert.equal(doc.getPageCount(), 3);
  assert.equal(doc.getTitle(), 'Merged');
  const [p1, p2, p3] = doc.getPages();
  assert.deepEqual([p1.getWidth(), p1.getHeight()], [500, 300]);
  assert.equal(p2.getRotation().angle, 90);
  assert.equal(p3.getRotation().angle, 270);
  assert.equal(await pageCount(out), 3);
});

test('turns images into pages', async () => {
  const sources = [
    { kind: 'image', name: 'tall.png', bytes: PNG_1x1, type: 'image/png' },
    { kind: 'image', name: 'wide.png', bytes: PNG_2x1 },
  ];
  const a4 = await PDFDocument.load(await buildPdf(sources, [{ src: 0, index: 0, rotation: 0 }, { src: 1, index: 0, rotation: 0 }]));
  const [square, wide] = a4.getPages();
  assert.deepEqual([Math.round(square.getWidth()), Math.round(square.getHeight())], [595, 842]);
  assert.deepEqual([Math.round(wide.getWidth()), Math.round(wide.getHeight())], [842, 595]); // landscape for wide pictures
  const own = await PDFDocument.load(await buildPdf(sources, [{ src: 1, index: 0, rotation: 0 }], { pageSize: 'image' }));
  assert.deepEqual([own.getPages()[0].getWidth(), own.getPages()[0].getHeight()], [2, 1]);
});

test('splits into one PDF per page inside a zip', async () => {
  const a = await makePdf('A', 3);
  const zip = await splitToZip([{ kind: 'pdf', name: 'a.pdf', bytes: a }], [0, 1, 2].map((index) => ({ src: 0, index, rotation: 0 })), 'Report.pdf');
  const files = unzipSync(zip);
  assert.deepEqual(Object.keys(files).sort(), ['Report-p1.pdf', 'Report-p2.pdf', 'Report-p3.pdf']);
  for (const bytes of Object.values(files)) assert.equal(await pageCount(bytes), 1);
});

test('clear errors', async () => {
  await assert.rejects(() => buildPdf([], []), /No pages/);
  await assert.rejects(() => pageCount(Uint8Array.of(1, 2, 3)), /Not a readable PDF/);
  const a = await makePdf('A', 1);
  await assert.rejects(() => buildPdf([{ kind: 'pdf', name: 'a.pdf', bytes: a }], [{ src: 0, index: 5, rotation: 0 }]), /has no page 6/);
});
