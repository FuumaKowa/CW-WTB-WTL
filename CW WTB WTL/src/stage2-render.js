import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { crc32 } from 'node:zlib';
import { zipEntries } from './photo-zip.js';

const run = promisify(execFile);
const executable = (name, directory) => directory
  ? resolve(directory, name + (process.platform === 'win32' ? '.exe' : ''))
  : name;
const images = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const stage2Cta = 'Shahril | PEA 3727 | 019-388 5057';
const xml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[character]));

async function workspace(work) {
  const cwd = await mkdtemp(join(tmpdir(), 'nhc-content-'));
  try { return await work(cwd, (name, bytes) => writeFile(join(cwd, name), bytes)); }
  finally { await rm(cwd, { recursive: true, force: true }); }
}

export async function renderStage2Poster(template, fields, primaryPhoto) {
  const tokens = { ...fields, photo: 'data:image/jpeg;base64,' + primaryPhoto.toString('base64'), cta: stage2Cta };
  for (const required of ['photo', 'title', 'location', 'price', 'cta']) {
    if (!template.includes('{{' + required + '}}')) throw Error('The approved poster template is missing ' + required + '.');
  }
  const svg = template.replace(/\{\{([a-z]+)\}\}/g, (match, key) => {
    if (!Object.hasOwn(tokens, key)) throw Error('Unknown poster template field ' + key + '.');
    return xml(tokens[key]);
  });
  return workspace(async (cwd, write) => {
    await write('poster.svg', svg);
    const args = ['-background', 'white', 'poster.svg', 'PNG24:poster.png'];
    try { await run(executable('magick', process.env.NHC_STAGE2_IMAGEMAGICK_DIR), args, { cwd, timeout: 45000 }); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await run('convert', args, { cwd, timeout: 45000 });
    }
    const bytes = await readFile(join(cwd, 'poster.png'));
    if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw Error('Poster verification failed.');
    return bytes;
  });
}

export async function renderStage2Video(photos, poster, caption, theme) {
  return workspace(async (cwd, write) => {
    const ffmpegDirectory = process.env.NHC_STAGE2_FFMPEG_DIR;
    const ffmpeg = executable('ffmpeg', ffmpegDirectory);
    const runVideo = (args, timeout = 180000) => run(ffmpeg,
      ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, timeout });
    await write('poster.png', poster);
    const font = process.env.NHC_STAGE2_VIDEO_FONT ?? (process.platform === 'win32' ?
      join(process.env.SystemRoot ?? 'C:\\Windows', 'Fonts', 'arial.ttf') :
      '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');
    await copyFile(font, join(cwd, 'caption.ttf'));
    const list = [];
    const frames = [
      ...photos.map((photo, index) => ({ name: 'photo-' + index + '.jpg', bytes: photo.bytes,
        caption: caption + '\n' + photo.caption })),
      { name: 'poster.png' }
    ];
    for (const [index, frame] of frames.entries()) {
      if (frame.bytes) await write(frame.name, frame.bytes);
      if (frame.caption) await write('caption.txt', frame.caption);
      const fit = 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:' + theme.background;
      const lower = frame.caption ? ",drawbox=x=0:y=1470:w=1080:h=450:color=" + theme.background + 
        "@0.95:t=fill,drawtext=fontfile=caption.ttf:textfile=caption.txt:expansion=none:fontcolor=white:fontsize=36:line_spacing=18:x=54:y=1535" : '';
      const output = 'frame-' + index + '.png';
      await runVideo(['-i', frame.name, '-vf', fit + lower, '-frames:v', '1', '-threads', '1', output]);
      list.push("file '" + output + "'", 'duration ' + (index === frames.length - 1 ? 5 : 40 / photos.length).toFixed(6));
    }
    list.push("file 'frame-" + (frames.length - 1) + ".png'");
    await write('frames.txt', list.join('\n') + '\n');
    await runVideo(['-f', 'concat', '-safe', '1', '-i', 'frames.txt', '-t', '45', '-vf', 'fps=30,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '21', '-movflags', '+faststart', '-an', 'video.mp4'], 600000);
    const probe = await run(executable('ffprobe', ffmpegDirectory),
      ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', 'video.mp4'], { cwd, timeout: 15000 });
    const info = JSON.parse(probe.stdout);
    const video = info.streams.find(stream => stream.codec_type === 'video');
    const duration = Number(info.format.duration);
    if (video?.codec_name !== 'h264' || video.width !== 1080 || video.height !== 1920 ||
        Math.abs(duration - 45) > 0.1 || info.streams.some(stream => stream.codec_type === 'audio'))
      throw Error('The video did not pass format, dimension, duration and silent-audio checks.');
    const decoded = await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'info', '-xerror', '-i', 'video.mp4',
      '-vf', 'blackdetect=d=0.15:pix_th=0.10:pic_th=0.98', '-f', 'null', '-'], { cwd, timeout: 300000 });
    if (decoded.stderr.includes('black_start:')) throw Error('The video contains an unexpected black segment.');
    return { bytes: await readFile(join(cwd, 'video.mp4')), duration, format: 'MP4 / H.264 / 1080 × 1920 / silent',
      qa: 'Full stream decoded without errors or detected black segments. Visual playback and clipping were not checked.' };
  });
}

function dimensions(bytes) {
  if (bytes.subarray(1, 4).toString() === 'PNG') return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 255) {
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if ([192, 193, 194].includes(marker)) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    if (length < 2) break;
    at += 2 + length;
  }
  throw Error('A report image cannot be verified.');
}

export async function stage2Docx(sections, assets, links = []) {
  const para = (value, heading = false) => '<w:p>' + (heading ? '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' : '') +
    '<w:r><w:t xml:space="preserve">' + xml(value) + '</w:t></w:r></w:p>';
  const embeds = assets.map((asset, index) => {
    const [width, height] = dimensions(asset.bytes);
    const scale = Math.min(5200000 / width, 6100000 / height);
    const size = 'cx="' + Math.round(width * scale) + '" cy="' + Math.round(height * scale) + '"';
    const id = index + 1;
    const filename = 'asset-' + id + (asset.bytes.subarray(1, 4).toString() === 'PNG' ? '.png' : '.jpg');
    return { filename, bytes: asset.bytes, rel: '<Relationship Id="image' + id + '" Type="' + images + '" Target="media/' + filename + '"/>',
      paragraph: para(asset.name) + '<w:p><w:r><w:drawing><wp:inline><wp:extent ' + size + '/>' +
      '<wp:docPr id="' + id + '" name="' + filename + '"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic><pic:nvPicPr><pic:cNvPr id="' + id + '" name="' + filename + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip r:embed="image' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ' + size + '/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
      '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>' };
  });
  const hyperlinks = links.map(({ name, url }, index) => {
    const target = URL.parse(url);
    if (!target || target.origin !== 'https://drive.google.com' || target.username || target.password)
      throw Error('The Word report contains a file link outside the verified Drive archive.');
    const id = 'link' + (index + 1);
    return {
      rel: '<Relationship Id="' + id + '" Type="' + office + 'hyperlink" Target="' + xml(target.href) + '" TargetMode="External"/>',
      paragraph: '<w:p><w:hyperlink r:id="' + id + '"><w:r><w:rPr><w:color w:val="1155CC"/><w:u w:val="single"/>' +
        '</w:rPr><w:t>' + xml(name) + '</w:t></w:r></w:hyperlink></w:p>'
    };
  });
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const content = '<w:document xmlns:w="' + word + '" xmlns:r="' + office.slice(0, -1) + '"' +
    ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' +
    ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<w:body>' + sections.map(([heading, text]) => para(heading, true) + String(text).split('\n').map(line => para(line)).join('')).join('') +
    (hyperlinks.length ? para('Open source deliverables in Google Drive', true) + hyperlinks.map(entry => entry.paragraph).join('') : '') +
    embeds.map(asset => asset.paragraph).join('') + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const entries = [
    ['[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'],
    ['_rels/.rels', '<Relationships xmlns="' + relationships + '"><Relationship Id="document" Type="' + office + 'officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/_rels/document.xml.rels', '<Relationships xmlns="' + relationships + '"><Relationship Id="styles" Type="' + office + 'styles" Target="styles.xml"/>' +
      embeds.map(asset => asset.rel).join('') + hyperlinks.map(entry => entry.rel).join('') + '</Relationships>'],
    ['word/styles.xml', '<w:styles xmlns:w="' + word + '"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/><w:pPr><w:keepNext/><w:spacing w:before="260" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style></w:styles>'],
    ['word/document.xml', content],
    ...embeds.map(asset => ['word/media/' + asset.filename, asset.bytes])
  ];
  const result = [];
  for await (const bytes of zipEntries(entries.map(([name, bytes]) => [name, Buffer.from(bytes)]))) result.push(bytes);
  return Buffer.concat(result);
}

// Stage 2 writes an uncompressed ZIP with an Open XML part for every embedded image.
export function verifyStage2Docx(bytes, expectedImages, expectedLinks) {
  const invalid = () => { throw Error('The Master Marketing Report DOCX failed its package integrity checks.'); };
  if (!Buffer.isBuffer(bytes) || bytes.length < 22) invalid();
  const end = bytes.length - 22;
  if (bytes.readUInt32LE(end) !== 0x06054b50) invalid();
  const directory = bytes.readUInt32LE(end + 16);
  const count = bytes.readUInt16LE(end + 10);
  if (directory + bytes.readUInt32LE(end + 12) !== end) invalid();
  const entries = new Map();
  let position = directory;
  for (let i = 0; i < count; i++) {
    if (position + 46 > end || bytes.readUInt32LE(position) !== 0x02014b50) invalid();
    const nameLength = bytes.readUInt16LE(position + 28);
    const filename = bytes.toString('utf8', position + 46, position + 46 + nameLength);
    const size = bytes.readUInt32LE(position + 24);
    const crc = bytes.readUInt32LE(position + 16);
    const local = bytes.readUInt32LE(position + 42);
    if (local + 30 > directory || bytes.readUInt32LE(local) !== 0x04034b50 ||
        bytes.readUInt16LE(local + 8) !== 0 || bytes.readUInt32LE(local + 22) !== size ||
        bytes.readUInt16LE(local + 26) !== nameLength || entries.has(filename) ||
        bytes.toString('utf8', local + 30, local + 30 + nameLength) !== filename) invalid();
    const dataStart = local + 30 + nameLength + bytes.readUInt16LE(local + 28);
    if (dataStart + size > directory) invalid();
    const data = bytes.subarray(dataStart, dataStart + size);
    if (crc32(data) !== crc) invalid();
    entries.set(filename, data);
    position += 46 + nameLength + bytes.readUInt16LE(position + 30) + bytes.readUInt16LE(position + 32);
  }
  const document = entries.get('word/document.xml')?.toString() ?? '';
  const rels = entries.get('word/_rels/document.xml.rels')?.toString() ?? '';
  if (position !== end || !entries.has('[Content_Types].xml') || !entries.has('_rels/.rels') || !document.includes('</w:document>') ||
      [...entries.keys()].filter(name => name.startsWith('word/media/')).length !== expectedImages ||
      (document.match(/<w:hyperlink /g) ?? []).length !== expectedLinks ||
      (rels.match(/TargetMode="External"/g) ?? []).length !== expectedLinks) invalid();
}
