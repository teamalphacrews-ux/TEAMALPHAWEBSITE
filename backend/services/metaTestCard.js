'use strict';

const { crc32, deflateSync } = require('node:zlib');

// A fixed, metadata-free QA image. Each glyph row uses the low five bits.
const glyph = {
  A: [14, 17, 17, 31, 17, 17, 17], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], G: [15, 16, 16, 23, 17, 17, 15],
  I: [31, 4, 4, 4, 4, 4, 31], M: [17, 27, 21, 21, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14], S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
  X: [17, 17, 10, 4, 10, 17, 17],
};

function chunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4, 4, 'ascii');
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function testCard() {
  const width = 640, height = 360;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 3; // Indexed color. Each scanline starts with a zero filter byte.
  const palette = Buffer.from('0b162114303e22615d40e5c9f2f9fa', 'hex');
  const rows = Buffer.alloc((width + 1) * height);
  function rect(x, y, w, h, color) {
    for (let j = y; j < y + h; j++) {
      const start = (width + 1) * j + 1 + x;
      rows.fill(color, start, start + w);
    }
  }
  function label(text, y, size, advance, color) {
    [...text].forEach((ch, i) => glyph[ch]?.forEach((bits, row) => {
      for (let col = 0; col < 5; col++) {
        if (bits & (16 >> col)) rect(62 + i * advance + col * size, y + row * size, size, size,
          ch === 'X' ? 3 : color);
      }
    }));
  }
  // Viewfinder corners and status indicator.
  for (const x of [24, 614]) for (const y of [24, 334]) {
    rect(x === 24 ? x : x - 24, y, 26, 2, 2);
    rect(x, y === 24 ? y : y - 24, 2, 26, 2);
  }
  label('STUDIOXOS', 127, 7, 42, 4);
  label('IMAGE TEST', 205, 4, 31, 3);
  for (let y = -63; y <= 63; y++) {
    for (let x = -63; x <= 63; x++) {
      const r2 = x * x + y * y;
      if (r2 <= 63 ** 2) rect(521 + x, 180 + y, 1, 1, r2 > 60 ** 2 ? 2 : 1);
    }
  }
  for (let x = -30; x <= 30; x++) rect(517 + x, 196 - Math.abs(x + 8), 10, 10, 3);

  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('PLTE', palette), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { testCard };
