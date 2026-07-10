/**
 * packages/core/src/browserDecoder.ts
 *
 * Browser-native ImageDecoder implementation.
 *
 * Uses createImageBitmap + OffscreenCanvas + getImageData, which are
 * available in all modern browser workers and main threads, but NOT in
 * Node.js.  Inject a fake decoder in unit tests so this file is never
 * called from Node.
 */
import type { ImageDecoder, ImageRepresentation } from "@sfn-ink-suite/contracts";

export const browserImageDecoder: ImageDecoder = {
  async decode(source: File | Blob): Promise<ImageRepresentation> {
    const bitmap = await createImageBitmap(source);
    const { width, height } = bitmap;

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      throw new Error(
        "@sfn-ink-suite/core: failed to obtain 2D context from OffscreenCanvas.",
      );
    }

    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    const imageData = ctx.getImageData(0, 0, width, height);
    const rgba = new Uint8Array(imageData.data.buffer);

    return {
      width,
      height,
      rgba,
      mimeType: source instanceof File ? source.type : "image/unknown",
      sourceName: source instanceof File ? source.name : "blob",
    };
  },
};
