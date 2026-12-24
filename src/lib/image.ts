// src/lib/image.ts — make a photo small enough to send. A phone photo is often over the 5 MB limit, and the
// smaller copy also loads faster for everybody and no longer carries the place where it was taken.
const SMALL_ENOUGH = 1024 * 1024
const MAX_PIXELS = 12_000_000      // what a phone can still draw

export async function shrinkImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp|heic|heif|bmp|avif)$/.test(file.type) || (file.size <= SMALL_ENOUGH && file.type !== 'image/heic')) return file
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const w = img.naturalWidth, h = img.naturalHeight
    // The short side decides, so a long screenshot of a page stays readable.
    const k = Math.min(1, 1600 / Math.min(w, h), Math.sqrt(MAX_PIXELS / (w * h)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)      // a see-through picture gets paper behind it
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .86))
    return blob && blob.size < file.size ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file
  } catch { return file }                                                         // a format this browser cannot open
  finally { URL.revokeObjectURL(url) }
}

/** Shrink, then check. Returns the file to send, or the sentence to show. */
export async function readyImage(file: File): Promise<File | string> {
  if (!file.type.startsWith('image/')) return 'Please choose an image file.'
  const small = await shrinkImage(file)
  return small.size > 5 * 1024 * 1024 ? 'Image must be under 5 MB.' : small
}
