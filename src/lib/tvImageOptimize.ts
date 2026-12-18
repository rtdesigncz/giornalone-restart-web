// src/lib/tvImageOptimize.ts
"use client";

/**
 * Downscales huge images (e.g. 16000x9000 Canva exports or 4K/Retina PNGs) on an HTML5 canvas
 * before uploading to Supabase Storage so low-RAM Smart TV browsers never OOM-crash or reload!
 */
export async function optimizeTvImageFile(
  file: File,
  options: { maxDim: number; preserveTransparency?: boolean; jpegQuality?: number }
): Promise<{ file: File; width: number | null; height: number | null; mime: string }> {
  const { maxDim, preserveTransparency = false, jpegQuality = 0.9 } = options;

  // Never touch SVG or animated GIF
  const lowerName = file.name.toLowerCase();
  if (
    file.type === "image/svg+xml" ||
    file.type === "image/gif" ||
    lowerName.endsWith(".svg") ||
    lowerName.endsWith(".gif")
  ) {
    return { file, width: null, height: null, mime: file.type || "image/png" };
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      const origW = img.naturalWidth || 0;
      const origH = img.naturalHeight || 0;
      URL.revokeObjectURL(objectUrl);

      if (!origW || !origH) {
        resolve({ file, width: null, height: null, mime: file.type || "image/jpeg" });
        return;
      }

      const needsResize = origW > maxDim || origH > maxDim;
      const needsCompress = file.size > 1.5 * 1024 * 1024;
      if (!needsResize && !needsCompress) {
        resolve({ file, width: origW, height: origH, mime: file.type || "image/jpeg" });
        return;
      }

      const scale = needsResize ? Math.min(maxDim / origW, maxDim / origH) : 1;
      const targetW = Math.max(1, Math.round(origW * scale));
      const targetH = Math.max(1, Math.round(origH * scale));

      try {
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve({ file, width: origW, height: origH, mime: file.type || "image/jpeg" });
          return;
        }

        // For opaque slide images, fill black/white? Slides are full-bleed 16:9 photos/graphics;
        // if preserveTransparency is false AND file is huge PNG, export crisp JPEG 0.90 (~10x lighter!)
        const isPng = file.type === "image/png" || lowerName.endsWith(".png");
        const outMime = preserveTransparency && isPng ? "image/png" : "image/jpeg";
        if (outMime === "image/jpeg") {
          ctx.fillStyle = "#000000";
          ctx.fillRect(0, 0, targetW, targetH);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, targetW, targetH);

        canvas.toBlob(
          (blob) => {
            if (!blob || blob.size >= file.size * 0.98 && !needsResize) {
              resolve({ file, width: origW, height: origH, mime: file.type || "image/jpeg" });
              return;
            }
            const ext = outMime === "image/png" ? "png" : "jpg";
            const baseName = file.name.replace(/\.[^.]+$/, "");
            const optFile = new File([blob], `${baseName}.${ext}`, { type: outMime });
            resolve({ file: optFile, width: targetW, height: targetH, mime: outMime });
          },
          outMime,
          outMime === "image/jpeg" ? jpegQuality : undefined
        );
      } catch {
        resolve({ file, width: origW, height: origH, mime: file.type || "image/jpeg" });
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ file, width: null, height: null, mime: file.type || "image/jpeg" });
    };

    img.src = objectUrl;
  });
}
