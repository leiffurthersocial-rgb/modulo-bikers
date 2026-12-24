/** Minimal Radiance .hdr reader and writer (run-length encoded RGBE). */
export function readHdr(buffer) {
  const start = buffer.indexOf('\n\n') + 2;
  const eol = buffer.indexOf('\n', start);
  const [, height, , width] = buffer.toString('latin1', start, eol).split(' ').map(Number);
  const data = new Float32Array(width * height * 3);
  const row = new Uint8Array(width * 4);
  let i = eol + 1;
  for (let y = 0; y < height; y++) {
    if (buffer[i] !== 2 || buffer[i + 1] !== 2) throw new Error('Only run-length encoded .hdr files are supported');
    i += 4;
    for (let c = 0; c < 4; c++) for (let x = 0; x < width;) {
      let n = buffer[i++];
      if (n > 128) { n -= 128; row.fill(buffer[i++], c * width + x, c * width + x + n); } else { row.set(buffer.subarray(i, i + n), c * width + x); i += n; }
      x += n;
    }
    for (let x = 0; x < width; x++) {
      const scale = 2 ** (row[3 * width + x] - 136);
      for (let c = 0; c < 3; c++) data[(y * width + x) * 3 + c] = row[c * width + x] * scale;
    }
  }
  return { width, height, data };
}

export function writeHdr(width, height, data) {
  const bytes = [...Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, 'latin1')];
  const row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const max = Math.max(data[i], data[i + 1], data[i + 2]);
      const e = max > 1e-9 ? Math.floor(Math.log2(max)) + 1 : -128;
      for (let c = 0; c < 3; c++) row[c * width + x] = max > 1e-9 ? Math.min(255, data[i + c] * 2 ** (8 - e)) : 0;
      row[3 * width + x] = e + 128;
    }
    bytes.push(2, 2, width >> 8, width & 255);
    for (let c = 0; c < 4; c++) {
      const r = row.subarray(c * width, (c + 1) * width);
      for (let x = 0; x < width;) {
        let n = 1;
        while (x + n < width && n < 127 && r[x + n] === r[x]) n++;
        if (n > 2) { bytes.push(128 + n, r[x]); x += n; continue; }
        const s = x;
        x += n;
        while (x < width && x - s < 126 && !(r[x] === r[x + 1] && r[x] === r[x + 2])) x++;
        bytes.push(x - s, ...r.subarray(s, x));
      }
    }
  }
  return Buffer.from(bytes);
}
