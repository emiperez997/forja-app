import { isRasterImage } from './image-type';

const bytes = (text: string) => Buffer.from(text, 'latin1');

describe('isRasterImage', () => {
  it.each([
    ['JPEG', '\xff\xd8\xff\xe0..'],
    ['PNG', '\x89PNG\r\n\x1a\n..'],
    ['GIF87a', 'GIF87a..'],
    ['GIF89a', 'GIF89a..'],
    ['WebP', 'RIFF\x00\x00\x00\x00WEBPVP8 '],
  ])('acepta %s', (_name, content) => {
    expect(isRasterImage(bytes(content))).toBe(true);
  });

  it.each([
    ['SVG', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['HTML', '<!doctype html>'],
    ['WAV, que también es RIFF', 'RIFF\x00\x00\x00\x00WAVEfmt '],
    ['PNG cortado', '\x89PNG'],
    ['vacío', ''],
  ])('rechaza %s', (_name, content) => {
    expect(isRasterImage(bytes(content))).toBe(false);
  });
});
