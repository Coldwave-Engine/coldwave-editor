const MAX_PNG_BYTES = 256 * 1024;

/** Bounded inline PNGs only; remote URLs and active image formats are never accepted. */
export function pngDataUrl(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil(MAX_PNG_BYTES / 3) * 4 + 22 ||
    !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    return undefined;
  try {
    const png = atob(value.slice(22));
    if (
      png.length < 24 ||
      png.length > MAX_PNG_BYTES ||
      png.slice(0, 8) !== "\x89PNG\r\n\x1a\n" ||
      png.slice(12, 16) !== "IHDR"
    )
      return undefined;
    return value;
  } catch {
    return undefined;
  }
}
