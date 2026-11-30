/** Rasterises the SVG export onto a canvas; no library, nothing leaves the browser. */
const MAX_SIDE = 8000;

export function svgToPngBlob(svg: string): Promise<Blob> {
  const width = Number(/<svg[^>]*\swidth="([\d.]+)"/.exec(svg)?.[1]) || 1200;
  const height = Number(/<svg[^>]*\sheight="([\d.]+)"/.exec(svg)?.[1]) || 800;
  // Twice the pixels for a sharp image, but never past what browsers can allocate.
  const scale = Math.min(2, MAX_SIDE / Math.max(width, height));
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  return new Promise<Blob>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!context) return reject(new Error('Canvas is not available.'));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        blob => (blob ? resolve(blob) : reject(new Error('PNG export failed.'))),
        'image/png'
      );
    };
    image.onerror = () => reject(new Error('The graph image could not be rendered.'));
    image.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}
