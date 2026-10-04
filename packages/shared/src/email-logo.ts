import { Buffer } from "node:buffer";
import { deflateSync, inflateSync } from "node:zlib";
import logo from "../data/email-logo.json";

const base = inflateSync(Buffer.from(logo.base, "base64"));
const check = inflateSync(Buffer.from(logo.check, "base64"));

/** 图形像素来自网页 SVG；这里只给完成勾着色并封装 PNG，不重新绘制图形。 */
export function emailLogoPng(color: string): string {
  const rgb = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16));
  const pixels = Buffer.from(base);
  for (let index = 0; index < check.length; index++) {
    const opacity = check[index]! / 255;
    if (opacity === 0) continue;
    const offset = index * 4;
    const backgroundOpacity = base[offset + 3]! / 255;
    const alpha = opacity + backgroundOpacity * (1 - opacity);
    for (let channel = 0; channel < 3; channel++) {
      pixels[offset + channel] = Math.round((rgb[channel]! * opacity + base[offset + channel]! * backgroundOpacity * (1 - opacity)) / alpha);
    }
    pixels[offset + 3] = Math.round(alpha * 255);
  }
  const stride = logo.size * 4;
  const rows = Buffer.alloc((stride + 1) * logo.size);
  for (let row = 0; row < logo.size; row++) {
    pixels.copy(rows, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(logo.size, 0);
  header.writeUInt32BE(logo.size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "ascii");
  data.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, data.length + 8)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8);
  return chunk;
}
