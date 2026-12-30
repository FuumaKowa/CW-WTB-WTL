const rasterFormats = new Map([
  ['image/jpeg', 'JPEG'], ['image/jpg', 'JPEG'], ['image/pjpeg', 'JPEG'],
  ['image/png', 'PNG'], ['image/apng', 'PNG'], ['image/webp', 'WEBP'], ['image/gif', 'GIF'],
  ['image/bmp', 'BMP'], ['image/x-ms-bmp', 'BMP'], ['image/tiff', 'TIFF'], ['image/x-tiff', 'TIFF'],
  ['image/heic', 'HEIC'], ['image/heif', 'HEIF'], ['image/avif', 'AVIF'],
  ['image/jxl', 'JXL'], ['image/jp2', 'JP2'], ['image/jpeg2000', 'JP2'], ['image/jpx', 'JPX'],
  ['image/vnd.microsoft.icon', 'ICO'], ['image/x-icon', 'ICO'],
  ['image/x-portable-bitmap', 'PBM'], ['image/x-portable-graymap', 'PGM'], ['image/x-portable-pixmap', 'PPM'],
  ['image/x-tga', 'TGA'], ['image/x-pcx', 'PCX'], ['image/vnd.adobe.photoshop', 'PSD'],
  ['image/x-adobe-dng', 'DNG'], ['image/x-canon-cr2', 'CR2'], ['image/x-nikon-nef', 'NEF'], ['image/x-sony-arw', 'ARW']
]);

export const stage2ImageFormat = mimeType => rasterFormats.get(mimeType?.toLowerCase());
