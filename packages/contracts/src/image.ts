/**
 * Image representation and decoder contracts.
 *
 * ImageRepresentation is the canonical in-memory form of a decoded image:
 * raw RGBA pixels plus the metadata needed for histogram computation and
 * project bookkeeping.
 *
 * ImageDecoder is injectable so that unit tests can run without a browser
 * or WebGL context.  The production implementation (browserImageDecoder in
 * packages/core) uses createImageBitmap / OffscreenCanvas / getImageData.
 */

/** Raw decoded image data in RGBA byte order. */
export interface ImageRepresentation {
  /** Pixel width of the decoded image; must be > 0. */
  width: number;
  /** Pixel height of the decoded image; must be > 0. */
  height: number;
  /**
   * Interleaved RGBA bytes (one byte per channel, 0–255).
   * Length must equal width × height × 4.
   */
  rgba: Uint8Array;
  /** MIME type reported by the source (e.g. "image/png"). */
  mimeType: string;
  /**
   * Human-readable source name (File.name, or "blob" for plain Blobs).
   * Used for project naming and debug logging.
   */
  sourceName: string;
}

/** Decodes a File or Blob into an ImageRepresentation. */
export interface ImageDecoder {
  decode(source: File | Blob): Promise<ImageRepresentation>;
}
