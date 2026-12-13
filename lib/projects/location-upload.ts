const SUPPORTED_LOCATION_IMAGE_TYPES = Object.freeze({
  "image/png": {
    extension: "png",
    matches: (bytes: Uint8Array) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  "image/jpeg": {
    extension: "jpg",
    matches: (bytes: Uint8Array) => startsWith(bytes, [0xff, 0xd8, 0xff]),
  },
  "image/webp": {
    extension: "webp",
    matches: (bytes: Uint8Array) => (
      startsWith(bytes, [0x52, 0x49, 0x46, 0x46])
      && at(bytes, 8, [0x57, 0x45, 0x42, 0x50])
    ),
  },
});

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return at(bytes, 0, signature);
}

function at(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  return bytes.length >= offset + signature.length
    && signature.every((value, index) => bytes[offset + index] === value);
}

/** An upload whose type or bytes are refused; its message is written for the person uploading. */
export class LocationImageTypeError extends Error {
  constructor(message: string) { super(message); this.name = "LocationImageTypeError"; }
}

/**
 * Validate both the browser-declared type and the file signature, then return
 * the only extension the server may persist for those bytes.
 */
export function locationImageExtension(contentType: string, bytes: Uint8Array): string {
  const imageType = SUPPORTED_LOCATION_IMAGE_TYPES[
    contentType as keyof typeof SUPPORTED_LOCATION_IMAGE_TYPES
  ];
  if (!imageType) {
    throw new LocationImageTypeError("Location reference must be a PNG, JPEG, or WebP image.");
  }
  if (!imageType.matches(bytes)) {
    throw new LocationImageTypeError(`Uploaded file does not match the declared ${contentType} image type.`);
  }
  return imageType.extension;
}
