# OCR asset licenses

Bundled locally (no CDN, no runtime download). All components are Apache-2.0.

| Asset | Source | License |
|---|---|---|
| `tesseract.js` (engine, npm) | https://github.com/naptha/tesseract.js | Apache-2.0 |
| `tesseract-core-lstm.wasm.js` / `.wasm` | https://github.com/naptha/tesseract.js-core | Apache-2.0 |
| `lang/ara.traineddata.gz` | https://github.com/tesseract-ocr/tessdata (Arabic) | Apache-2.0 |
| `lang/eng.traineddata.gz` | https://github.com/tesseract-ocr/tessdata (English) | Apache-2.0 |

The traineddata files are the uncompressed models from `tessdata` (not `tessdata_best`),
gzipped for local serving. Tesseract OCR and the tessdata models are distributed under
the Apache License 2.0.