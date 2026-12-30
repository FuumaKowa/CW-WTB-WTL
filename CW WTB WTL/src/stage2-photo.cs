using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

public static class ListingPhotoCorrection
{
    private static byte Pixel(double value)
    {
        return (byte)Math.Max(0, Math.Min(255, Math.Round(value)));
    }

    public static string Edit(string input, string output)
    {
        using (var image = Image.FromFile(input, true))
        {
            if ((long)image.Width * image.Height > 24000000) throw new InvalidDataException("Photo exceeds the processing size limit.");
            if (image.PropertyIdList.Contains(0x112))
            {
                var transforms = new [] { RotateFlipType.RotateNoneFlipNone, RotateFlipType.RotateNoneFlipX,
                    RotateFlipType.Rotate180FlipNone, RotateFlipType.Rotate180FlipX, RotateFlipType.Rotate90FlipX,
                    RotateFlipType.Rotate90FlipNone, RotateFlipType.Rotate270FlipX, RotateFlipType.Rotate270FlipNone };
                int orientation = image.GetPropertyItem(0x112).Value[0];
                if (orientation >= 1 && orientation <= 8) image.RotateFlip(transforms[orientation - 1]);
            }
            using (var bitmap = new Bitmap(image.Width, image.Height, PixelFormat.Format24bppRgb))
            {
                using (var canvas = Graphics.FromImage(bitmap)) canvas.DrawImageUnscaled(image, 0, 0);
                var size = new Rectangle(0, 0, bitmap.Width, bitmap.Height);
                var locked = bitmap.LockBits(size, ImageLockMode.ReadWrite, PixelFormat.Format24bppRgb);
                try
                {
                    int stride = locked.Stride;
                    if (stride <= 0) throw new InvalidDataException("Unsupported image scan direction.");
                    var pixels = new byte[stride * bitmap.Height];
                    Marshal.Copy(locked.Scan0, pixels, 0, pixels.Length);
                    double luma = 0;
                    int samples = 0, neutrals = 0;
                    var balance = new double[3];
                    for (int y = 0; y < bitmap.Height; y += 8)
                    for (int x = 0; x < bitmap.Width; x += 8)
                    {
                        int p = y * stride + x * 3;
                        int b = pixels[p], g = pixels[p + 1], r = pixels[p + 2];
                        double light = .0722 * b + .7152 * g + .2126 * r;
                        luma += light;
                        samples++;
                        if (light < 45 || light > 210 || Math.Max(r, Math.Max(g, b)) - Math.Min(r, Math.Min(g, b)) > 16) continue;
                        balance[0] += b; balance[1] += g; balance[2] += r;
                        neutrals++;
                    }
                    double exposure = Math.Max(.96, Math.Min(1.08, 125 / Math.Max(1, luma / samples)));
                    double midpoint = balance.Average();
                    var smooth = (byte[])pixels.Clone();
                    for (int y = 0; y < bitmap.Height; y++)
                    for (int x = 0; x < bitmap.Width; x++)
                    for (int channel = 0; channel < 3; channel++)
                    {
                        int p = y * stride + x * 3 + channel;
                        double white = neutrals * 10 > samples && balance[channel] > 0 ?
                            Math.Max(.985, Math.Min(1.015, midpoint / balance[channel])) : 1;
                        smooth[p] = Pixel((pixels[p] * exposure * white - 128) * 1.025 + 128);
                    }
                    for (int y = 1; y + 1 < bitmap.Height; y++)
                    for (int x = 1; x + 1 < bitmap.Width; x++)
                    for (int channel = 0; channel < 3; channel++)
                    {
                        int p = y * stride + x * 3 + channel;
                        double surround = (smooth[p - stride] + smooth[p + stride] + smooth[p - 3] + smooth[p + 3]) / 4.0;
                        double difference = smooth[p] - surround;
                        pixels[p] = Pixel(smooth[p] + (Math.Abs(difference) >= 4 ? .18 * difference : 0));
                    }
                    for (int y = 0; y < bitmap.Height; y++)
                    for (int x = 0; x < bitmap.Width; x++)
                    {
                        if (x != 0 && y != 0 && x + 1 != bitmap.Width && y + 1 != bitmap.Height) continue;
                        int p = y * stride + x * 3;
                        Array.Copy(smooth, p, pixels, p, 3);
                    }
                    Marshal.Copy(pixels, 0, locked.Scan0, pixels.Length);
                }
                finally { bitmap.UnlockBits(locked); }
                var jpeg = ImageCodecInfo.GetImageEncoders().Single(encoder => encoder.MimeType == "image/jpeg");
                using (var settings = new EncoderParameters(1))
                {
                    settings.Param[0] = new EncoderParameter(Encoder.Quality, 93L);
                    bitmap.Save(output, jpeg, settings);
                }
                return bitmap.Width + "x" + bitmap.Height;
            }
        }
    }
}

