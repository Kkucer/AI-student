import { materialRecognitionSide } from "./material-types";

export async function openMaterialImage(file: Blob) {
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => header[index] === value);
  const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  const webp = String.fromCharCode(...header.slice(0,4)) === "RIFF" && String.fromCharCode(...header.slice(8)) === "WEBP";
  if (!png && !jpeg && !webp) throw new Error("文件不是可读取的 PNG、JPG 或 WebP 图片。");
  return createImageBitmap(file).catch(() => { throw new Error("无法打开图片，请重新导出为 PNG 或 JPG 后导入。"); });
}

export async function renderMaterialImage(file: Blob, canvas: HTMLCanvasElement, maxSide = materialRecognitionSide) {
  const image = await openMaterialImage(file);
  try {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("无法生成原图预览。");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    image.close();
  }
}
