// OCR Web Worker (integration plan §6/§7).
//
// Runs tesseract.js off the main thread. One worker, one language set at a
// time; the provider terminates and recreates it when the language changes so
// at most one model is resident. Results are returned in logical reading order
// with per-word boxes in canvas backing pixels.

import { createWorker, type ImageLike, type Worker as TesseractWorker } from 'tesseract.js';
import { isInitRequest, isRecognizeRequest } from '@/services/ocr/ocr-worker-protocol';
import type { OCRWorkerRequest, OCRWorkerResponse } from '@/services/ocr/ocr-worker-protocol';
import { scriptOfText } from '@/services/ocr/language';
import { OCR_ASSETS } from '@/services/ocr/ocrAssets';
import type {
  OCRBBox,
  OCRDirection,
  OCRLanguage,
  OCRLine,
  OCRPageResult,
  OCRParagraph,
  OCRWord,
} from '@/services/ocr/types';

interface WorkerScope {
  postMessage(message: OCRWorkerResponse): void;
  onmessage: ((event: MessageEvent<OCRWorkerRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;

let worker: TesseractWorker | null = null;
let activeLangs: OCRLanguage[] = [];

interface TessBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface TessWord {
  text: string;
  confidence: number;
  bbox: TessBox;
}

interface TessLine {
  text: string;
  bbox: TessBox;
  words: TessWord[];
}

interface TessParagraph {
  text: string;
  bbox: TessBox;
  lines: TessLine[];
}

interface TessBlock {
  text: string;
  bbox: TessBox;
  paragraphs: TessParagraph[];
}

const toBox = (bbox: TessBox): OCRBBox => ({
  x0: bbox.x0,
  y0: bbox.y0,
  x1: bbox.x1,
  y1: bbox.y1,
});

const dirForScript = (text: string): OCRDirection =>
  scriptOfText(text) === 'arabic' ? 'rtl' : 'ltr';

const mapResult = (data: { text?: string; blocks?: TessBlock[] | null }): OCRPageResult => {
  const words: OCRWord[] = [];
  const lines: OCRLine[] = [];
  const paragraphs: OCRParagraph[] = [];
  let wordIndex = 0;
  let lineIndex = 0;
  const blocks = data.blocks ?? [];
  blocks.forEach((block, paragraphIndex) => {
    const paragraphWords: OCRWord[] = [];
    const paragraphLines: OCRLine[] = [];
    const lineMidpoint = (line: { bbox?: { y0: number; y1: number } }): number =>
      line.bbox ? (line.bbox.y0 + line.bbox.y1) / 2 : 0;
    (block.paragraphs ?? []).forEach((paragraph) => {
      const sourceLines = [...(paragraph.lines ?? [])].sort(
        (a, b) => lineMidpoint(a) - lineMidpoint(b),
      );
      sourceLines.forEach((line) => {
        const lineWords: OCRWord[] = [];
        const lineDir = dirForScript(line.text ?? '');
        const sourceWords = [...(line.words ?? [])].sort((a, b) =>
          lineDir === 'rtl' ? b.bbox.x0 - a.bbox.x0 : a.bbox.x0 - b.bbox.x0,
        );
        sourceWords.forEach((word) => {
          const mapped: OCRWord = {
            index: wordIndex++,
            text: word.text,
            bbox: toBox(word.bbox),
            confidence: word.confidence ?? 0,
            paragraphIndex,
            lineIndex,
            script: scriptOfText(word.text),
            dir: dirForScript(word.text),
          };
          words.push(mapped);
          lineWords.push(mapped);
          paragraphWords.push(mapped);
        });
        if (lineWords.length > 0) {
          const mappedLine: OCRLine = {
            index: lineIndex++,
            text: lineWords.map((w) => w.text).join(' '),
            bbox: toBox(line.bbox),
            paragraphIndex,
            dir: dirForScript(line.text ?? ''),
            words: lineWords,
          };
          lines.push(mappedLine);
          paragraphLines.push(mappedLine);
        }
      });
    });
    if (paragraphWords.length > 0) {
      paragraphs.push({
        index: paragraphIndex,
        text: paragraphWords.map((w) => w.text).join(' '),
        bbox: toBox(block.bbox),
        script: scriptOfText(block.text ?? ''),
        dir: dirForScript(block.text ?? ''),
        lines: paragraphLines,
      });
    }
  });
  return {
    text: words.map((w) => w.text).join(' '),
    words,
    lines,
    paragraphs,
    languages: activeLangs,
    width: 0,
    height: 0,
    ocrVersion: OCR_ASSETS.version,
  };
};

const handleInit = async (message: Extract<OCRWorkerRequest, { type: 'init' }>) => {
  activeLangs = message.langs;
  const langs = message.langs.join('+');
  worker = await createWorker(langs, 1, {
    corePath: message.corePath,
    langPath: message.langPath,
    workerPath: message.workerPath,
    cacheMethod: 'none',
    logger: (m) => {
      scope.postMessage({
        type: 'progress',
        id: message.id,
        status: m.status,
        progress: m.progress,
      });
    },
    errorHandler: (error) => {
      scope.postMessage({
        type: 'error',
        id: message.id,
        message: error instanceof Error ? error.message : String(error),
      });
    },
  });
  scope.postMessage({ type: 'ready' });
};

const handleRecognize = async (message: Extract<OCRWorkerRequest, { type: 'recognize' }>) => {
  if (!worker) throw new Error('OCR worker is not initialized');
  const result = await worker.recognize(
    message.image as ImageLike,
    {
      rotateAuto: message.rotateAuto ?? false,
      ...(message.rect ? { rectangle: message.rect } : {}),
    },
    { blocks: true },
  );
  const mapped = mapResult(result.data);
  scope.postMessage({
    type: 'result',
    id: message.id,
    data: { ...mapped, width: message.width, height: message.height, languages: activeLangs },
  });
};

scope.onmessage = (event) => {
  const message = event.data;
  const run = async () => {
    try {
      if (isInitRequest(message)) await handleInit(message);
      else if (isRecognizeRequest(message)) await handleRecognize(message);
      else if (message.type === 'terminate') {
        await worker?.terminate();
        worker = null;
        activeLangs = [];
      }
    } catch (error) {
      const id = 'id' in message ? String(message.id) : '';
      scope.postMessage({
        type: 'error',
        id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
  void run();
};
