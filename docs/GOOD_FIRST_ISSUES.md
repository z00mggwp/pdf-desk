# Good first issues

## 1. Compress PDFs

Add a "Smaller file" option that re-renders image-heavy pages as JPEG at a chosen quality.

## 2. Page numbers

Add an option to stamp page numbers (bottom centre or bottom right) on the output.

## 3. Watermark text

Let people add a diagonal text watermark ("COPY", "DRAFT") with opacity control.

## 4. Offline support

Add a service worker so the app works with no connection after the first visit, and a web app manifest so it can be installed.

## 5. Turkish and other languages

Translate the interface. Keep strings in one object so more languages are easy to add.

## 6. Split every N pages

The `chunk()` helper exists in `src/pdf.js`; add a UI option to split into files of N pages each.