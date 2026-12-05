// OCR Web Worker (integration plan §6/§7).
//
// Reserved for future off-main-thread OCR. PaddleOCR runs on the main thread
// via ONNX Runtime; this worker is not currently wired to any provider.
// Kept as a minimal message router so any future worker-based OCR has a place.

import { isInitRequest, isRecognizeRequest } from '@/services/ocr/ocr-worker-protocol';
import type { OCRWorkerRequest, OCRWorkerResponse } from '@/services/ocr/ocr-worker-protocol';

interface WorkerScope {
  postMessage(message: OCRWorkerResponse): void;
  onmessage: ((event: MessageEvent<OCRWorkerRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (_event) => {
  const _message = _event.data;
  // No active OCR worker implementation — PaddleOCR runs on the main thread.
  // Future: route init/recognize requests to an on-thread ONNX provider.
  try {
    if (isInitRequest(_message)) {
      scope.postMessage({ type: 'ready' });
    } else if (isRecognizeRequest(_message)) {
      scope.postMessage({
        type: 'error',
        id: _message.id,
        message: 'OCR worker not implemented — use main-thread PaddleOcrProvider',
      });
    } else if (_message.type === 'terminate') {
      // nothing to terminate
    }
  } catch (error) {
    const id = 'id' in _message ? String(_message.id) : '';
    scope.postMessage({
      type: 'error',
      id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
