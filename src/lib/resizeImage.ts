// Shrink a receipt photo on the phone before upload (FR-018): max 1280 px, JPEG, ≤ ~300 KB.
const MAX_BYTES = 300 * 1024

export async function resizeImage(file: Blob, maxSide = 1280): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  let scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  let quality = 0.7
  for (;;) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((ok, fail) =>
      canvas.toBlob((b) => (b ? ok(b) : fail(new Error('encode failed'))), 'image/jpeg', quality),
    )
    if (blob.size <= MAX_BYTES || canvas.width < 400) return blob
    if (quality > 0.45) quality -= 0.1
    else scale *= 0.8
  }
}
