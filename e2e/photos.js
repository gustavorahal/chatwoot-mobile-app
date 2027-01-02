// Photos that can be recognized after the app changed them: each has its own color, with a white band
// at the top and a black one at the bottom.
const { execFileSync } = require('child_process');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } = require('fs');
const os = require('os');
const path = require('path');

const WHATSAPP_LIMIT = 5_000_000;
const COLORS = { red: [200, 40, 40], green: [40, 160, 40], blue: [40, 40, 200] };
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];
// How a camera marks a photo that it stored lying on its side.
const ROTATED = 6;

const PHOTOS = [
  // Over the limit of WhatsApp and stored on its side, as phones do.
  { name: 'e2e-red.jpg', color: 'red', width: 3000, height: 4000, noise: 120, isRotated: true },
  { name: 'e2e-green.heic', color: 'green', width: 1200, height: 1600, noise: 0 },
  { name: 'e2e-blue.jpg', color: 'blue', width: 1200, height: 1600, noise: 0 },
];

const sips = (...args) => execFileSync('sips', args, { stdio: 'ignore' });

const createBitmap = (width, height, getPixel) => {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const bitmap = Buffer.alloc(54 + rowSize * height);
  bitmap.write('BM');
  bitmap.writeUInt32LE(bitmap.length, 2);
  bitmap.writeUInt32LE(54, 10);
  bitmap.writeUInt32LE(40, 14);
  bitmap.writeInt32LE(width, 18);
  bitmap.writeInt32LE(height, 22);
  bitmap.writeUInt16LE(1, 26);
  bitmap.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [red, green, blue] = getPixel(x, y);
      // Bitmaps start at the bottom row.
      const offset = 54 + rowSize * (height - 1 - y) + x * 3;
      bitmap[offset] = blue;
      bitmap[offset + 1] = green;
      bitmap[offset + 2] = red;
    }
  }
  return bitmap;
};

/** A JPEG header that says how to turn the photo. */
const orientationHeader = orientation => {
  const tiff = Buffer.from('49492a00080000000100120103000100000000000000000000000000', 'hex');
  tiff.writeUInt16LE(orientation, 18);
  const body = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const start = Buffer.from([0xff, 0xe1, 0, body.length + 2]);
  return Buffer.concat([start, body]);
};

const createPhoto = (folder, { name, color, width, height, noise, isRotated }) => {
  const file = path.join(folder, name);
  const source = `${file}.bmp`;
  const getPixel = (x, y) => {
    const isBand = y < height / 8 || y >= (height * 7) / 8;
    if (isBand) return y < height / 2 ? WHITE : BLACK;
    const shift = (Math.random() - 0.5) * noise;
    return COLORS[color].map(value => Math.max(0, Math.min(255, value + shift)));
  };
  writeFileSync(
    source,
    isRotated
      ? createBitmap(height, width, (x, y) => getPixel(width - 1 - y, x))
      : createBitmap(width, height, getPixel),
  );
  sips('-s', 'format', name.endsWith('.heic') ? 'heic' : 'jpeg', source, '--out', file);
  rmSync(source);
  if (isRotated) {
    const jpeg = readFileSync(file);
    writeFileSync(
      file,
      Buffer.concat([jpeg.subarray(0, 2), orientationHeader(ROTATED), jpeg.subarray(2)]),
    );
  }
};

/** Each photo is one day older than the one before, which sets their order in the photo picker. */
const createPhotos = folder => {
  mkdirSync(folder, { recursive: true });
  PHOTOS.forEach((photo, index) => {
    createPhoto(folder, photo);
    const date = new Date(2026, 11, 20 - index, 12);
    utimesSync(path.join(folder, photo.name), date, date);
  });
};

const SIGNATURES = { jpeg: 'ffd8ff', png: '89504e47' };

/** What the flows need to know about an uploaded photo. */
const describePhoto = bytes => {
  const format = Object.keys(SIGNATURES).find(key =>
    bytes.toString('hex', 0, 4).startsWith(SIGNATURES[key]),
  );
  if (!format) return { fitsWhatsApp: false };

  const folder = mkdtempSync(path.join(os.tmpdir(), 'e2e-photo-'));
  try {
    const source = path.join(folder, `photo.${format}`);
    const small = path.join(folder, 'small.bmp');
    const side = 40;
    writeFileSync(source, bytes);
    // This also turns the photo as its header says, like any viewer.
    sips('-z', `${side}`, `${side}`, '-s', 'format', 'bmp', source, '--out', small);
    const bitmap = readFileSync(small);
    const start = bitmap.readUInt32LE(10);
    const bytesPerPixel = bitmap.readUInt16LE(28) / 8;
    const isBottomUp = bitmap.readInt32LE(22) > 0;
    const rowSize = Math.ceil((side * bytesPerPixel) / 4) * 4;
    const readPixel = (x, y) => {
      const offset = start + rowSize * (isBottomUp ? side - 1 - y : y) + x * bytesPerPixel;
      return [bitmap[offset + 2], bitmap[offset + 1], bitmap[offset]];
    };
    const middle = side / 2;
    const center = readPixel(middle, middle);
    return {
      color: Object.keys(COLORS)[center.indexOf(Math.max(...center))],
      isUpright:
        Math.min(...readPixel(middle, 1)) > 200 && Math.max(...readPixel(middle, side - 2)) < 60,
      fitsWhatsApp: bytes.length <= WHATSAPP_LIMIT,
    };
  } finally {
    rmSync(folder, { recursive: true });
  }
};

module.exports = { PHOTOS, createPhotos, describePhoto };
