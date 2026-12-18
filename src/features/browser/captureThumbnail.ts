import { pngDataUrl } from "@/platform/pngDataUrl";

/** Called only after an explicit Capture. The result is bounded, inline and memory-only. */
export async function captureThumbnail(base64: string): Promise<string | undefined> {
  if (base64.length > Math.ceil((4 * 1024 * 1024) / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return;
  try {
    const header = atob(base64.slice(0, 32));
    if (header.slice(0, 8) !== "\x89PNG\r\n\x1a\n" || header.slice(12, 16) !== "IHDR") return;
    const dimension = (offset: number) =>
      new DataView(Uint8Array.from(header, (c) => c.charCodeAt(0)).buffer).getUint32(offset);
    const width = dimension(16),
      height = dimension(20);
    if (!width || !height || width > 8192 || height > 8192 || width * height > 16_777_216) return;
    return await new Promise<string | undefined>((resolve) => {
      const image = new Image();
      const finish = (value?: string) => {
        clearTimeout(timer);
        image.onload = image.onerror = null;
        image.src = "";
        resolve(value);
      };
      const timer = setTimeout(() => finish(), 3000);
      image.onerror = () => finish();
      image.onload = () => {
        try {
          const scale = Math.min(1, 320 / width, 180 / height);
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          const context = canvas.getContext("2d");
          if (!context) return finish();
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          finish(pngDataUrl(canvas.toDataURL("image/png")));
        } catch {
          finish();
        }
      };
      image.src = "data:image/png;base64," + base64;
    });
  } catch {
    return;
  }
}
