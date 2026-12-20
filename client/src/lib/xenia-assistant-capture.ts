export type AssistantCapture = { name: string; dataUrl: string };

const MAX_ORIGINAL_BYTES = 12 * 1024 * 1024;
const MAX_CAPTURE_BYTES = 500000;
const MAX_DIMENSION = 1600;

async function decodeCapture(file: File) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap as CanvasImageSource, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch { /* Older Safari versions can still decode through an image element. */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('No se pudo leer la captura. Probá con otra imagen.'));
      element.src = url;
    });
    return { source: image as CanvasImageSource, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function fitsCapture(dataUrl: string) {
  if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(dataUrl)) return false;
  const encoded = dataUrl.split(',')[1];
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  return encoded.length * 3 / 4 - padding <= MAX_CAPTURE_BYTES;
}

/** Re-encode locally: one bounded image, without original file metadata. */
export async function prepareAssistantCapture(file: File): Promise<AssistantCapture> {
  if (!['image/png', 'image/jpeg'].includes(file.type)) throw new Error('Elegí una captura PNG o JPEG.');
  if (!file.size || file.size > MAX_ORIGINAL_BYTES) throw new Error('La captura original debe ocupar hasta 12 MB.');
  const image = await decodeCapture(file);
  try {
    if (!image.width || !image.height || !Number.isFinite(image.width * image.height)) throw new Error('No se pudo leer la captura. Probá con otra imagen.');
    let scale = Math.min(1, MAX_DIMENSION / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    for (let attempt = 0; attempt < 6; attempt++) {
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No se pudo preparar la captura en este navegador.');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image.source, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (fitsCapture(png)) return { name: 'captura.png', dataUrl: png };
      for (const quality of [0.88, 0.76, 0.64, 0.52]) {
        const jpeg = canvas.toDataURL('image/jpeg', quality);
        if (fitsCapture(jpeg)) return { name: 'captura.jpg', dataUrl: jpeg };
      }
      scale *= 0.8;
    }
    throw new Error('No se pudo ajustar la captura. Elegí una imagen más pequeña.');
  } finally {
    image.release();
  }
}
