import * as pdfjs from 'pdfjs-dist';
import { buildPdf, isPdf, pageCount, parseRanges, safeName, sniffImage, splitToZip } from './pdf.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', import.meta.url).href;

const $ = (sel) => document.querySelector(sel);
const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599', '#e03131', '#5f3dc4'];

/** @type {import('./pdf.js').Source[]} */
const sources = [];
/** @type {{ id: number, src: number, index: number, rotation: number, selected: boolean }[]} */
let pages = [];
let nextId = 1;
let lastClicked = -1;
const thumbs = new Map(); // "src:index" -> data URL
const docs = new Map(); // src -> pdfjs document

// ---------- loading ----------
async function addFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  busy(`Reading ${files.length} file${files.length > 1 ? 's' : ''}…`);
  const problems = [];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      if (isPdf(bytes)) {
        const n = await pageCount(bytes);
        const src = sources.push({ kind: 'pdf', name: f.name, bytes }) - 1;
        for (let i = 0; i < n; i++) pages.push({ id: nextId++, src, index: i, rotation: 0, selected: false });
      } else if (sniffImage(bytes)) {
        const src = sources.push({ kind: 'image', name: f.name, bytes, type: sniffImage(bytes) }) - 1;
        pages.push({ id: nextId++, src, index: 0, rotation: 0, selected: false });
      } else {
        problems.push(`${f.name}: only PDF, JPG and PNG files work`);
      }
    } catch (e) {
      problems.push(`${f.name}: ${e.message}`);
    }
  }
  busy('');
  if (problems.length) toast(problems.join('\n'), true);
  render();
}

async function thumbnail(src, index) {
  const key = `${src}:${index}`;
  if (thumbs.has(key)) return thumbs.get(key);
  const s = sources[src];
  let url;
  if (s.kind === 'image') {
    url = URL.createObjectURL(new Blob([s.bytes], { type: s.type }));
  } else {
    if (!docs.has(src)) docs.set(src, pdfjs.getDocument({ data: s.bytes.slice() }).promise);
    const doc = await docs.get(src);
    const page = await doc.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 220 / Math.max(base.width, base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width * 2);
    canvas.height = Math.ceil(viewport.height * 2);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: viewport.scale * 2 }) }).promise;
    url = canvas.toDataURL('image/jpeg', 0.8);
  }
  thumbs.set(key, url);
  return url;
}

// ---------- rendering ----------
const lazy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      lazy.unobserve(e.target);
      const img = e.target.querySelector('img');
      thumbnail(Number(e.target.dataset.src), Number(e.target.dataset.index))
        .then((url) => {
          img.src = url;
          e.target.classList.add('ready');
        })
        .catch(() => e.target.classList.add('broken'));
    }
  },
  { rootMargin: '400px' },
);

function render() {
  const grid = $('#grid');
  document.body.classList.toggle('has-pages', pages.length > 0);
  grid.replaceChildren();
  pages.forEach((p, i) => {
    const s = sources[p.src];
    const card = document.createElement('div');
    card.className = 'card' + (p.selected ? ' selected' : '');
    card.draggable = true;
    card.dataset.i = String(i);
    card.dataset.src = String(p.src);
    card.dataset.index = String(p.index);
    card.style.setProperty('--tag', COLORS[p.src % COLORS.length]);
    card.innerHTML = `
      <div class="sheet"><img alt="" style="transform: rotate(${p.rotation}deg)"></div>
      <div class="meta"><span class="num">${i + 1}</span><span class="from"></span></div>
      <div class="tools">
        <button type="button" data-act="left" title="Rotate left">⟲</button>
        <button type="button" data-act="right" title="Rotate right">⟳</button>
        <button type="button" data-act="del" title="Remove page">✕</button>
      </div>`;
    card.querySelector('.from').textContent = s.kind === 'pdf' ? `${s.name} · p${p.index + 1}` : s.name;
    const cached = thumbs.get(`${p.src}:${p.index}`);
    if (cached) {
      card.querySelector('img').src = cached;
      card.classList.add('ready');
    } else lazy.observe(card);
    grid.append(card);
  });
  const sel = pages.filter((p) => p.selected).length;
  $('#count').textContent = `${pages.length} page${pages.length === 1 ? '' : 's'} from ${sources.length} file${sources.length === 1 ? '' : 's'}`;
  $('#selinfo').textContent = sel ? `${sel} selected` : '';
  $('#download').textContent = sel ? `Download ${sel} selected page${sel === 1 ? '' : 's'}` : 'Download PDF';
  for (const b of document.querySelectorAll('[data-needs-sel]')) b.disabled = !sel;
}

// ---------- actions ----------
const target = () => (pages.some((p) => p.selected) ? pages.filter((p) => p.selected) : pages);

function rotate(list, by) {
  for (const p of list) p.rotation = (((p.rotation + by) % 360) + 360) % 360;
  render();
}

function remove(list) {
  const ids = new Set(list.map((p) => p.id));
  pages = pages.filter((p) => !ids.has(p.id));
  render();
}

function save(bytes, name, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function outName() {
  const first = sources[pages[0]?.src]?.name ?? 'document';
  const v = $('#name').value.trim();
  return safeName(v || (sources.length > 1 ? 'merged' : first));
}

async function run(label, fn) {
  busy(label);
  try {
    await fn();
  } catch (e) {
    toast(e.message, true);
  } finally {
    busy('');
  }
}

$('#download').onclick = () =>
  run('Building your PDF…', async () => {
    const bytes = await buildPdf(sources, target(), { pageSize: $('#imgsize').value, title: outName() });
    save(bytes, `${outName()}.pdf`, 'application/pdf');
    toast(`Saved ${outName()}.pdf (${bytes.length < 1048576 ? `${Math.max(1, Math.round(bytes.length / 1024))} KB` : `${(bytes.length / 1048576).toFixed(1)} MB`})`);
  });

$('#split').onclick = () =>
  run('Splitting…', async () => {
    const zip = await splitToZip(sources, target(), outName());
    save(zip, `${outName()}-pages.zip`, 'application/zip');
  });

$('#extract').onsubmit = (e) => {
  e.preventDefault();
  try {
    const idx = parseRanges($('#range').value, pages.length);
    pages.forEach((p) => (p.selected = false));
    for (const i of idx) pages[i].selected = true;
    render();
    toast(`Selected ${new Set(idx).size} page(s). Press Download to save them.`);
  } catch (err) {
    toast(err.message, true);
  }
};

$('#rotl').onclick = () => rotate(target(), -90);
$('#rotr').onclick = () => rotate(target(), 90);
$('#del').onclick = () => remove(pages.filter((p) => p.selected));
$('#all').onclick = () => {
  const every = pages.every((p) => p.selected);
  pages.forEach((p) => (p.selected = !every));
  render();
};
$('#reverse').onclick = () => {
  pages.reverse();
  render();
};
$('#clear').onclick = () => {
  if (!confirm('Remove all pages and start over?')) return;
  pages = [];
  sources.length = 0;
  thumbs.clear();
  docs.clear();
  render();
};

$('#grid').addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const i = Number(card.dataset.i);
  const act = e.target.closest('button')?.dataset.act;
  if (act === 'left') return rotate([pages[i]], -90);
  if (act === 'right') return rotate([pages[i]], 90);
  if (act === 'del') return remove([pages[i]]);
  if (e.shiftKey && lastClicked >= 0) {
    const [a, b] = [Math.min(lastClicked, i), Math.max(lastClicked, i)];
    for (let k = a; k <= b; k++) pages[k].selected = true;
  } else if (e.ctrlKey || e.metaKey) {
    pages[i].selected = !pages[i].selected;
  } else {
    const only = pages[i].selected && pages.filter((p) => p.selected).length === 1;
    pages.forEach((p) => (p.selected = false));
    pages[i].selected = !only;
  }
  lastClicked = i;
  render();
});

// drag to reorder
let dragFrom = -1;
$('#grid').addEventListener('dragstart', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  dragFrom = Number(card.dataset.i);
  card.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/x-page', String(dragFrom));
});
$('#grid').addEventListener('dragover', (e) => {
  if (dragFrom < 0) return;
  e.preventDefault();
  const card = e.target.closest('.card');
  for (const c of document.querySelectorAll('.drop-before, .drop-after')) c.classList.remove('drop-before', 'drop-after');
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.classList.add(e.clientX < r.left + r.width / 2 ? 'drop-before' : 'drop-after');
});
$('#grid').addEventListener('drop', (e) => {
  if (dragFrom < 0) return;
  e.preventDefault();
  const card = e.target.closest('.card');
  if (card) {
    let to = Number(card.dataset.i) + (card.classList.contains('drop-after') ? 1 : 0);
    // dragging several selected pages moves them together
    const moving = pages[dragFrom].selected ? pages.filter((p) => p.selected) : [pages[dragFrom]];
    const before = pages.slice(0, to).filter((p) => !moving.includes(p)).length;
    const rest = pages.filter((p) => !moving.includes(p));
    rest.splice(before, 0, ...moving);
    pages = rest;
    to = before;
  }
  dragFrom = -1;
  render();
});
$('#grid').addEventListener('dragend', () => {
  dragFrom = -1;
  render();
});

// files from the OS
const drop = $('#drop');
for (const el of [document.body]) {
  el.addEventListener('dragover', (e) => {
    if (dragFrom >= 0 || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    document.body.classList.add('dropping');
  });
  el.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) document.body.classList.remove('dropping');
  });
  el.addEventListener('drop', (e) => {
    if (dragFrom >= 0 || !e.dataTransfer?.files.length) return;
    e.preventDefault();
    document.body.classList.remove('dropping');
    addFiles(e.dataTransfer.files);
  });
}
$('#file').onchange = (e) => {
  addFiles(e.target.files);
  e.target.value = '';
};
drop.onclick = () => $('#file').click();
$('#add').onclick = () => $('#file').click();

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea')) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && pages.some((p) => p.selected)) remove(pages.filter((p) => p.selected));
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && pages.length) {
    e.preventDefault();
    pages.forEach((p) => (p.selected = true));
    render();
  } else if (e.key.toLowerCase() === 'r' && pages.length) rotate(target(), e.shiftKey ? -90 : 90);
  else if (e.key === 'Escape') {
    pages.forEach((p) => (p.selected = false));
    render();
  }
});

// ---------- feedback ----------
function busy(text) {
  $('#busy').textContent = text;
  document.body.classList.toggle('is-busy', Boolean(text));
}
let toastTimer;
function toast(text, error = false) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'show' + (error ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), error ? 7000 : 3500);
}

render();
