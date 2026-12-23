> **Note:** This project is no longer actively developed. The code and releases stay available.

# pdf-desk

[![CI](https://github.com/z00mggwp/pdf-desk/actions/workflows/ci.yml/badge.svg)](https://github.com/z00mggwp/pdf-desk/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Merge, split, reorder and rotate PDFs in your browser. Your files never leave your device.**

**[Open pdf-desk →](https://z00mggwp.github.io/pdf-desk/)**

Most "free PDF" sites upload your contracts, bank statements and ID scans to their servers. pdf-desk does everything on your own computer, in the page: there is no server to upload to. It works offline once loaded.

- **Merge** any number of PDFs into one
- **Reorder** pages by dragging the thumbnails, or reverse the whole document
- **Rotate** and **remove** pages
- **Pick pages** with ranges like `1-3, 7, 10-`
- **Split** into one PDF per page (downloaded as a .zip)
- **Photos to PDF**: drop JPG or PNG photos, fitted on A4 / Letter or at their own size
- No signup, no watermark, no file size limit beyond your memory

Keyboard: <kbd>R</kbd> rotate, <kbd>Shift</kbd>+<kbd>R</kbd> rotate left, <kbd>Del</kbd> remove, <kbd>Ctrl</kbd>+<kbd>A</kbd> select all, <kbd>Esc</kbd> clear selection.

## Develop

```sh
npm install
npm test          # PDF logic tests (Node)
npm run build     # bundles src/ into site/
npm run serve     # http://localhost:8100
```

- `src/pdf.js`: page ranges, merging, rotation, photo pages, splitting (works in Node and browsers)
- `src/app.js`: the page grid, drag and drop, thumbnails
- Built on [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT), [PDF.js](https://github.com/mozilla/pdf.js) (Apache-2.0) and [fflate](https://github.com/101arrowz/fflate) (MIT).

## License

MIT