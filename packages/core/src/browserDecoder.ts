/**
 * packages/core/src/browserDecoder.ts
 *
 * Browser-native ImageDecoder implementation.
 *
 * Uses createImageBitmap + OffscreenCanvas (with HTMLCanvasElement fallback)
 * + getImageData.  Available in all modern browser workers and main threads,
 * but NOT in Node.js.  Inject a fake decoder in unit tests so this file is
 * never called from Node.
 *
 * Design notes:
 *  - MIME type is taken from source.type for both File and plain Blob.
 *  - File.name is used only when the global File constructor exists and the
 *    source is actually an instance of File.
 *  - ImageBitmap is always closed, including error paths.
 *  - Width and height are validated after bitmap creation.
 *  - The returned RGBA buffer is an owned copy (not a view over the
 *    ImageData backing store which is mutable and may be GC'd).
 *  - Falls back to document.createElement("canvas") when OffscreenCanvas is
 *    unavailable (e.g. some legacy main-thread environments).
 */
import type { ImageDecoder, ImageRepresentation } from "@sfn-ink-suite/contracts";

export const browserImageDecoder: ImageDecoder = {
  async decode(source: File | Blob): Promise<ImageRepresentation> {
    // Preserve MIME type for both File and plain Blob.
    const mimeType = source.type || "application/octet-stream";

    // Use File.name only when the global File constructor exists and source is
    // actually a File — do not assume File is always defined.
    const isFile =
      typeof File !== "undefined" && source instanceof File;
    const sourceName = isFile ? (source as File).name : "blob";

    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(source);
    } catch (err) {
      throw new Error(
        `@sfn-ink-suite/core: createImageBitmap failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const { width, height } = bitmap;

    if (width <= 0 || height <= 0) {
      bitmap.close();
      throw new Error(
        `@sfn-ink-suite/core: browserImageDecoder: decoded image has invalid ` +
        `dimensions (${width}×${height}). Width and height must both be > 0.`,
      );
    }

    // Prefer OffscreenCanvas; fall back to HTMLCanvasElement in environments
    // where OffscreenCanvas is not available.
    let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;

    if (typeof OffscreenCanvas !== "undefined") {
      ctx = new OffscreenCanvas(width, height).getContext("2d");
    } else {
      const htmlCanvas = document.createElement("canvas");
      htmlCanvas.width = width;
      htmlCanvas.height = height;
      ctx = htmlCanvas.getContext("2d");
    }

    if (!ctx) {
      bitmap.close();
      throw new Error(
        "@sfn-ink-suite/core: browserImageDecoder: failed to obtain 2D context from canvas.",
      );
    }

    // Always close the bitmap — even if drawImage throws.
    try {
      ctx.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }

    const imageData = ctx.getImageData(0, 0, width, height);

    // Return an owned copy of the RGBA bytes so callers receive stable,
    // independent memory — not an accidental alias over the ImageData's
    // mutable backing buffer.
    const rgba = new Uint8Array(
      imageData.data.buffer,
      imageData.data.byteOffset,
      imageData.data.byteLength,
    ).slice();

    return { width, height, rgba, mimeType, sourceName };
  },
};
