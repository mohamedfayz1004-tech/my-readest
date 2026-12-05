// Message protocol between the OCR provider (main thread) and the worker.
// Kept free of engine-specific types so both sides and the tests can import it.

import type { OCRLanguage, OCRPageResult } from './types';

export interface OCRInitRequest {
  type: 'init';
  id: string;
  langs: OCRLanguage[];
  corePath: string;
  wasmPath: string;
  workerPath: string;
  langPath: string;
}

export interface OCRRecognizeRequest {
  type: 'recognize';
  id: string;
  /** Canvas / OffscreenCanvas / ImageBitmap; opaque to the protocol. */
  image: unknown;
  width: number;
  height: number;
  /** Optional sub-rectangle in canvas px. */
  rect?: { left: number; top: number; width: number; height: number };
  rotateAuto?: boolean;
  /** OCR engine config (preserve_interword_spaces, psm, etc.). */
  ocrConfig?: Record<string, string | number>;
}

export interface OCRTerminateRequest {
  type: 'terminate';
}

export type OCRWorkerRequest = OCRInitRequest | OCRRecognizeRequest | OCRTerminateRequest;

export interface OCRReadyMessage {
  type: 'ready';
}

export interface OCRProgressMessage {
  type: 'progress';
  id: string;
  status: string;
  progress: number;
}

export interface OCRResultMessage {
  type: 'result';
  id: string;
  data: OCRPageResult;
}

export interface OCRErrorMessage {
  type: 'error';
  id: string;
  message: string;
}

export interface OCRCancelledMessage {
  type: 'cancelled';
  id: string;
}

export type OCRWorkerResponse =
  | OCRReadyMessage
  | OCRProgressMessage
  | OCRResultMessage
  | OCRErrorMessage
  | OCRCancelledMessage;

export const isInitRequest = (message: OCRWorkerRequest): message is OCRInitRequest =>
  message.type === 'init';

export const isRecognizeRequest = (message: OCRWorkerRequest): message is OCRRecognizeRequest =>
  message.type === 'recognize';
