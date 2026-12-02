export type {
  OCRBBox,
  OCRDirection,
  OCRLanguage,
  OCRLine,
  OCRPageInput,
  OCRPageOutcome,
  OCRPageResult,
  OCRPageSource,
  OCRParagraph,
  OCRProgress,
  OCRProgressStatus,
  OCRProvider,
  OCRScript,
  OCRWord,
  ParagraphLangPlan,
  LangRun,
  TextLayerClass,
  TextLayerItem,
  TextLayerProfile,
} from './types';
export {
  canvasBackingSize,
  canvasBoxToDisplay,
  canvasBoxToPdf,
  canvasToDisplay,
  canvasToPdf,
  pdfBoxToDisplay,
  pdfToCanvas,
  type Box,
  type Point,
  type ViewportLike,
} from './ocrGeometry';
export {
  classifyTextLayer,
  orderScore,
  profileTextLayer,
  TEXT_LAYER_THRESHOLDS,
  unionArea,
  type PageArea,
  type ProfileInput,
} from './scannedPage';
export {
  arabicFrac,
  languagesForPlan,
  planParagraph,
  planParagraphLangs,
  scriptOfText,
  selectLangForText,
  splitScriptRuns,
} from './language';
export {
  OCRCache,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_ENTRIES,
  type OCRCacheOptions,
  type OCRCacheStorage,
} from './ocrCache';
export {
  OCR_ASSETS,
  OCR_ASSET_BASE,
  coreJsPath,
  coreWasmPath,
  workerPath,
  modelFile,
  totalAssetBytes,
  type OCRModelAsset,
} from './ocrAssets';
export {
  computeInkRatio,
  inkRatioFromCanvas,
  renderPageToCanvas,
  type PdfDocLike,
  type PdfPageLike,
  type RenderParams,
  type RenderedPage,
} from './pdfRender';
export { TesseractJsProvider, type TesseractProviderConfig } from './TesseractJsProvider';
export { recognizePage, type RecognizePageParams } from './OCRService';
