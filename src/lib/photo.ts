/** Shrink a phone photo to a 1600px JPEG so it uploads quickly on course Wi-Fi or cell. */
export async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k)
  cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height)
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('Could not read that photo'))), 'image/jpeg', 0.85))
}

/** A same-app path from a query param, or null. Blocks protocol-relative and absolute URLs. */
export const safePath = (p: string | null) => (p && p.startsWith('/') && !p.startsWith('//') ? p : null)
