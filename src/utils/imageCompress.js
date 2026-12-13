/**
 * Client-side image resize/compression helper so phone-camera slip photos stay
 * well under Vercel's 4.5 MB serverless request payload limit while remaining
 * razor-sharp for OpenAI Vision OCR.
 */
export async function compressSlipForUpload(file, maxDimension = 1800, maxBytes = 1.6 * 1024 * 1024) {
  if (!file || typeof window === 'undefined') return file;
  const type = (file.type || '').toLowerCase();
  const isCompressibleImage =
    type.startsWith('image/') && !type.includes('svg') && !type.includes('gif');

  if (!isCompressibleImage || file.size <= maxBytes) {
    return file;
  }

  try {
    const imgUrl = URL.createObjectURL(file);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = imgUrl;
    });
    URL.revokeObjectURL(imgUrl);

    let { width, height } = img;
    if (Math.max(width, height) > maxDimension) {
      const ratio = maxDimension / Math.max(width, height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;

    // Keep exact original file.name so frontend result matching never breaks
    return new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    return file;
  }
}
