import { crc32 } from 'node:zlib';

export async function* zipEntries(files) {
  const directory = [];
  let offset = 0;

  function* entry(name, bytes) {
    const filename = Buffer.from(name);
    const checksum = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(33, 12); // 1980-01-01, the first DOS date.
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(filename.length, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    local.copy(central, 8, 6, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(Buffer.concat([central, filename]));
    offset += local.length + filename.length + bytes.length;
    yield local;
    yield filename;
    yield bytes;
  }

  for await (const [name, bytes] of files) yield* entry(name, bytes);
  const size = directory.reduce((total, part) => total + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  yield* directory;
  yield end;
}

// JPEG and PNG are already compressed. Store them directly in a streaming ZIP.
export async function* photoZip(ids, load, stopped = () => false) {
  if (stopped()) return;
  async function* files() {
    let number = 0;
    let offset = 0;
    let missing = 0;
    const batchSize = 4;
    for (let index = 0; index < ids.length && !stopped(); index += batchSize) {
      const batch = await Promise.allSettled(ids.slice(index, index + batchSize).map(load));
      if (stopped()) return;
      for (const result of batch) {
        if (result.status !== 'fulfilled' || !result.value || offset >= 0xf0000000 || number >= 65533) {
          missing++;
          continue;
        }
        const [mime, bytes] = result.value;
        const name = 'photo-' + String(++number).padStart(3, '0') + (mime === 'image/png' ? '.png' : '.jpg');
        offset += 30 + Buffer.byteLength(name) + bytes.length;
        yield [name, bytes];
      }
    }
    if (missing) yield ['missing-photos.txt', Buffer.from(
      missing + ' of ' + ids.length + ' photos could not be included. Check the original attachments in WhatsApp.\r\n')];
  }
  for await (const bytes of zipEntries(files())) {
    if (stopped()) return;
    yield bytes;
  }
}
