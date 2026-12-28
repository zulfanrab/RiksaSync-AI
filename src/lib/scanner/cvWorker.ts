/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  detectDocumentCorners,
  processDocumentPipeline,
  type CornerDetectionResult,
  type ProcessDocumentOptions,
} from './cvCore';

export type CvWorkerPayload =
  | {
      type: 'detect';
      buffer: ArrayBuffer;
      width: number;
      height: number;
    }
  | {
      type: 'process';
      buffer: ArrayBuffer;
      width: number;
      height: number;
      options: ProcessDocumentOptions;
    };

export type CvWorkerRequest = CvWorkerPayload & { id: number };

export type CvWorkerResponse =
  | {
      id: number;
      ok: true;
      type: 'detect';
      result: CornerDetectionResult;
    }
  | {
      id: number;
      ok: true;
      type: 'process';
      buffer: ArrayBuffer;
      width: number;
      height: number;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

// Menggunakan casting globalThis agar kompatibel penuh dengan tsconfig lib DOM (tanpa WebWorker lib)
const workerSelf = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<CvWorkerRequest>) => void) | null;
  postMessage: (msg: CvWorkerResponse, transfer?: Transferable[]) => void;
};

workerSelf.onmessage = (ev: MessageEvent<CvWorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'detect') {
      const rgba = new Uint8ClampedArray(msg.buffer);
      const result = detectDocumentCorners(rgba, msg.width, msg.height);
      workerSelf.postMessage({ id: msg.id, ok: true, type: 'detect', result });
      return;
    }

    if (msg.type === 'process') {
      const rgba = new Uint8ClampedArray(msg.buffer);
      const processed = processDocumentPipeline(rgba, msg.width, msg.height, msg.options);
      const outBuf = processed.rgba.buffer as ArrayBuffer;
      workerSelf.postMessage(
        {
          id: msg.id,
          ok: true,
          type: 'process',
          buffer: outBuf,
          width: processed.width,
          height: processed.height,
        },
        [outBuf]
      );
      return;
    }
  } catch (err: any) {
    workerSelf.postMessage({
      id: msg.id,
      ok: false,
      error: err?.message || 'Terjadi kesalahan saat memproses gambar.',
    });
  }
};
