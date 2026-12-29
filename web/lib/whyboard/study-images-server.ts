import "server-only";
import { BodyReadError, readBoundedBody } from "../bounded-body";
import { isMaterialRecognitionPng } from "../material-upload-server";
import { supportsModelImages, type ModelCredential } from "../tutor-provider";
import { attachmentCount, studyImageSide, studyImageUrlLimit } from "./attachments";
import { BoardError, isRecord } from "./validation";

// The browser exports baseline/progressive JPEG when a lossless screenshot is too large.
function validJpeg(bytes: Buffer) {
  if (bytes.length < 16 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length-2) !== 0xffd9) return false;
  let frame = false;
  for (let pos=2; pos+4<bytes.length;) {
    if (bytes[pos] !== 0xff) return false;
    const marker=bytes[pos+1], size=bytes.readUInt16BE(pos+2);
    if (size < 2 || pos+2+size >= bytes.length) return false;
    if (marker === 0xda) return frame;
    if (marker === 0xc0 || marker === 0xc2) {
      if (frame || size < 11) return false;
      const width=bytes.readUInt16BE(pos+7), height=bytes.readUInt16BE(pos+5);
      if (!width || !height || Math.max(width,height)>studyImageSide) return false;
      frame=true;
    }
    pos+=2+size;
  }
  return false;
}

function validImage(url:string) {
  if (url.length>studyImageUrlLimit || !/^data:image\/(png|jpeg);base64,/.test(url)) return false;
  const data=url.slice(url.indexOf(",")+1), bytes=Buffer.from(data,"base64");
  if (bytes.toString("base64")!==data) return false;
  if (url.startsWith("data:image/jpeg;")) return validJpeg(bytes);
  return isMaterialRecognitionPng(bytes,studyImageSide) && bytes.readUInt32BE(8)===13 && bytes.includes("IDAT") &&
    bytes.subarray(-12).equals(Buffer.from("0000000049454e44ae426082","hex"));
}

// Only valid image bytes get an extra allowance. Preserve the route's original text budget.
export async function readStudyJson(request:Request, textLimit:number, count=attachmentCount):Promise<unknown> {
  const bytes=await readBoundedBody(request,textLimit+count*studyImageUrlLimit);
  let body:unknown;
  try { body=JSON.parse(bytes.toString("utf8")); }
  catch(error) { if (bytes.length>textLimit) throw new BodyReadError(413); throw error; }
  let size=bytes.length;
  if (isRecord(body) && Array.isArray(body.materials) && body.materials.length<=count) {
    for (const item of body.materials) {
      if (!isRecord(item) || item.image===undefined) continue;
      if (typeof item.image!=="string" || !validImage(item.image)) throw new Error("Invalid image");
      size-=item.image.length;
    }
  }
  if (size>textLimit) throw new BodyReadError(413);
  return body;
}

export function requireVision(credential:ModelCredential) {
  if (!supportsModelImages(credential.provider,credential.model)) {
    throw new BoardError(409,"当前模型不支持看图。请在设置中切换到支持图片的模型，或移除图片后重试。");
  }
}
