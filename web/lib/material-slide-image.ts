import { restoreSlidePreview } from "./material-extract";
import { materialRecognitionSide, slidePreviewSize, type MaterialBlock, type SlideShape } from "./material-types";

async function localPicture(blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function paintShape(context: CanvasRenderingContext2D, value: Exclude<SlideShape, { kind: "picture" }>, width: number, height: number) {
  const x = value.x * width, y = value.y * height, w = value.width * width, h = value.height * height;
  if (value.kind === "label") {
    context.fillStyle = "#253650";
    context.font = "14px system-ui, sans-serif";
    context.fillText(value.text?.slice(0, 68) ?? "", x, Math.min(y + 15, height - 5));
    return;
  }
  context.beginPath();
  if (value.kind === "line") {
    context.moveTo(x + (value.flipX ? w : 0), y + (value.flipY ? h : 0));
    context.lineTo(x + (value.flipX ? 0 : w), y + (value.flipY ? 0 : h));
  } else if (value.kind === "ellipse") {
    context.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
  } else if (value.kind === "triangle") {
    const tip = value.flipY ? y + h : y;
    const base = value.flipY ? y : y + h;
    context.moveTo(x, base);
    context.lineTo(x + w / 2, tip);
    context.lineTo(x + w, base);
    context.closePath();
  } else {
    context.roundRect(x, y, w, h, Math.min(2, w / 2, h / 2));
  }
  context.fillStyle = "#eaf0fa";
  context.strokeStyle = "#51648a";
  context.lineWidth = 2;
  if (value.kind !== "line") context.fill();
  context.stroke();
}

function paintPicture(context: CanvasRenderingContext2D, value: Extract<SlideShape, { kind: "picture" }>,
  image: HTMLImageElement, width: number, height: number) {
  const w = value.width * width, h = value.height * height;
  const [x, y, croppedWidth, croppedHeight] = value.crop;
  context.save();
  context.translate(value.x * width + w / 2, value.y * height + h / 2);
  context.rotate(value.rotation * Math.PI / 180);
  context.scale(value.flipX ? -1 : 1, value.flipY ? -1 : 1);
  context.translate(-w / 2, -h / 2);
  context.beginPath();
  context.rect(0, 0, w, h);
  context.clip();
  context.drawImage(image, -x * w / croppedWidth, -y * h / croppedHeight, w / croppedWidth, h / croppedHeight);
  context.restore();
}

export async function recognitionSlideImage(file: File, source: MaterialBlock, signal: AbortSignal) {
  const block = source.slideAspectRatio === undefined ? await restoreSlidePreview(file, source.id) ?? source : source;
  signal.throwIfAborted();
  const shapes = block.shapes ?? [];
  if (!shapes.some(shape => shape.kind === "picture")) throw new Error("这张幻灯片没有可识别的嵌入图片，可手动转录。");

  const { width, height } = slidePreviewSize(block.slideAspectRatio);
  const scale = materialRecognitionSide / Math.max(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器无法生成幻灯片识别图。");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(canvas.width / width, canvas.height / height);
  const pictures = new Map<Blob, HTMLImageElement>();
  for (const shape of shapes) {
    signal.throwIfAborted();
    if (shape.kind !== "picture") {
      paintShape(context, shape, width, height);
      continue;
    }
    const image = pictures.get(shape.image) ?? await localPicture(shape.image);
    signal.throwIfAborted();
    pictures.set(shape.image, image);
    paintPicture(context, shape, image, width, height);
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("无法保存幻灯片识别图，可手动转录。"));
    }, "image/png");
  });
}
