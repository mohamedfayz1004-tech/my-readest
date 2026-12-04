// Local OCR asset manifest (integration plan §8, Option B: lazy local assets).
//
// Assets ship inside the app (`public/ocr`) and are served locally; there is no
// CDN and no cloud model download. The worker loads one core variant and the
// language models on demand. Sizes are the measured values recorded during
// evaluation (bytes).

import type { OCRLanguage } from './types';

export const OCR_ASSET_BASE = '/ocr/';

export interface OCRModelAsset {
  /** File name under `${OCR_ASSET_BASE}lang/`. */
  file: string;
  /** Extracted size in bytes. */
  bytes: number;
  /** Gzipped size in bytes (what is shipped). */
  gzBytes: number;
}

export const OCR_ASSETS = {
  version: 'ocr-1',
  workerFile: 'worker.min.js',
  core: {
    /** One LSTM WASM variant; the worker loads this single file. */
    jsFile: 'tesseract-core-lstm.wasm.js',
    wasmFile: 'tesseract-core-lstm.wasm',
    bytes: 3_896_484,
    wasmBytes: 2_855_361,
  },
  langDir: 'lang',
  models: {
    ara: { file: 'ara.traineddata.gz', bytes: 12_603_724, gzBytes: 11_441_070 },
    eng: { file: 'eng.traineddata.gz', bytes: 5_199_098, gzBytes: 2_947_299 },
  } satisfies Record<OCRLanguage, OCRModelAsset>,
} as const;

const assetUrl = (path: string): string => {
  const origin =
    typeof globalThis.location !== 'undefined' && globalThis.location.origin
      ? globalThis.location.origin
      : '';
  return `${origin}${path}`;
};

export const modelFile = (lang: OCRLanguage): string =>
  assetUrl(`${OCR_ASSET_BASE}${OCR_ASSETS.langDir}/${OCR_ASSETS.models[lang].file}`);

export const coreJsPath = (): string => assetUrl(`${OCR_ASSET_BASE}${OCR_ASSETS.core.jsFile}`);

export const workerPath = (): string => assetUrl(`${OCR_ASSET_BASE}${OCR_ASSETS.workerFile}`);

export const coreWasmPath = (): string => assetUrl(`${OCR_ASSET_BASE}${OCR_ASSETS.core.wasmFile}`);

export const langPath = (lang: OCRLanguage): string => modelFile(lang);

/** Total shipped bytes for the core variant plus both models (gz + wasm). */
export const totalAssetBytes = (): number =>
  OCR_ASSETS.core.bytes +
  OCR_ASSETS.core.wasmBytes +
  OCR_ASSETS.models.ara.gzBytes +
  OCR_ASSETS.models.eng.gzBytes;
