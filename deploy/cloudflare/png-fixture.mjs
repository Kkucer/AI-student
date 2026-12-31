import { crc32, deflateSync } from "node:zlib";

// Uncompressed grayscale scanlines give reproducible sizes without a real screenshot.
export function testPng(width=700,height=798) {
  function chunk(type,data) {
    const out=Buffer.alloc(data.length+12);
    out.writeUInt32BE(data.length);
    out.write(type,4);
    data.copy(out,8);
    out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
    return out;
  }
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height,4);
  header[8]=8;
  const pixels=Buffer.alloc((width+1)*height,255);
  for(let row=0;row<height;row++) pixels[row*(width+1)]=0;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",header),
    chunk("IDAT",deflateSync(pixels,{level:0})),chunk("IEND",Buffer.alloc(0))]).toString("base64");
}
