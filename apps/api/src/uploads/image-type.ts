const startsWith = (file: Buffer, signature: string, offset = 0) =>
  file.toString('latin1', offset, offset + signature.length) === signature;

/**
 * Si el contenido empieza como un JPEG, PNG, GIF o WebP. El mimetype y el nombre
 * los elige quien sube el archivo, así que no se miran. SVG queda afuera: es XML
 * y puede traer scripts.
 */
export function isRasterImage(file: Buffer): boolean {
  return (
    startsWith(file, '\xff\xd8\xff') ||
    startsWith(file, '\x89PNG\r\n\x1a\n') ||
    startsWith(file, 'GIF87a') ||
    startsWith(file, 'GIF89a') ||
    (startsWith(file, 'RIFF') && startsWith(file, 'WEBP', 8))
  );
}
