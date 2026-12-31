import { expect, it, vi } from "vite-plus/test";
import { readPicture } from "./fileThumbnails";
import { PHOTO_HEAD_BYTES } from "./photoPreview";

const MB = 1024 * 1024;
const SMALL = [0xff, 0xd8, 0xff, 0xdb, 1, 2, 3, 0xff, 0xd9];

/** The start of a photo from a camera that keeps `SMALL` in its Exif part, turned by a quarter. */
function photoHead() {
  const tiff = new DataView(new ArrayBuffer(56 + SMALL.length));
  tiff.setUint16(0, 0x4949);
  const shorts = [
    2, 42, 8, 1, 10, 0x0112, 12, 3, 18, 6, 26, 2, 28, 0x0201, 30, 4, 40, 0x0202, 42, 4,
  ];
  const longs = [4, 8, 14, 1, 22, 26, 32, 1, 36, 56, 44, 1, 48, SMALL.length];
  for (let i = 0; i < shorts.length; i += 2) tiff.setUint16(shorts[i]!, shorts[i + 1]!, true);
  for (let i = 0; i < longs.length; i += 2) tiff.setUint32(longs[i]!, longs[i + 1]!, true);
  SMALL.forEach((byte, i) => tiff.setUint8(56 + i, byte));
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...new Uint8Array(tiff.buffer)];
  return [0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2, ...exif, 0xff, 0xda, 0, 2];
}

it("reads only what a tile is worth on mobile data", async () => {
  const reads: [number, number][] = [];
  const reader = (head: readonly number[]) => {
    reads.length = 0;
    return vi.fn(async (offset: number, length: number) => {
      reads.push([offset, length]);
      const bytes = new Uint8Array(length);
      if (!offset) bytes.set(head);
      return bytes;
    });
  };
  const picture = await readPicture("a.JPG", 6 * MB, reader(photoHead()));
  expect(reads).toEqual([[0, PHOTO_HEAD_BYTES]]);
  expect([...picture!.subarray(-7)]).toEqual(SMALL.slice(2));
  expect(picture![31]).toBe(6);
  // Without a small picture inside, a big photo costs no more than its first bytes.
  expect(await readPicture("a.jpg", 6 * MB, reader([0xff, 0xd8]))).toBeNull();
  expect(reads).toEqual([[0, PHOTO_HEAD_BYTES]]);
  expect((await readPicture("a.jpg", MB, reader([0xff, 0xd8])))?.length).toBe(MB);
  expect(reads).toEqual([
    [0, PHOTO_HEAD_BYTES],
    [PHOTO_HEAD_BYTES, MB - PHOTO_HEAD_BYTES],
  ]);
  expect(await readPicture("a.png", 3 * MB, reader([]))).toBeNull();
  expect(reads).toEqual([]);
});
