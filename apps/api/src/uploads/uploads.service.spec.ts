import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { UploadsService } from './uploads.service';

type Callback = (error?: object, result?: object) => void;

describe('UploadsService', () => {
  const file = { buffer: Buffer.from('x') } as Express.Multer.File;
  const credentials = {
    CLOUDINARY_CLOUD_NAME: 'nube',
    CLOUDINARY_API_KEY: 'key',
    CLOUDINARY_API_SECRET: 'secret',
  };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  /** Cloudinary simulado: responde `error` o `result` cuando termina el envío. */
  function upload(error?: object, result?: object) {
    const uploadStream = jest
      .spyOn(cloudinary.uploader, 'upload_stream')
      .mockImplementation(((_options: object, done: Callback) => ({
        end: () => done(error, result),
      })) as never);
    const service = new UploadsService(new ConfigService(credentials));
    return { response: service.uploadImage(file, 'u1'), uploadStream };
  }

  it('devuelve la URL y le pide a Cloudinary solo imágenes comunes', async () => {
    const { response, uploadStream } = upload(undefined, { secure_url: 'u' });
    await expect(response).resolves.toEqual({ url: 'u' });
    expect(uploadStream.mock.calls[0][0]).toMatchObject({
      folder: 'forja/u1',
      allowed_formats: ['jpg', 'png', 'webp', 'gif'],
    });
  });

  it.each([
    [400, 415],
    [401, 502],
    [499, 502],
    [undefined, 502],
  ])(
    'un error %s de Cloudinary sale como %s, sin detalles',
    async (from, to) => {
      const { response } = upload({ http_code: from, message: 'api_key 1234' });
      await expect(response).rejects.toMatchObject({
        status: to,
        message: expect.not.stringContaining('1234') as string,
      });
    },
  );

  it('sin configurar arranca igual y responde 503', () => {
    const service = new UploadsService(new ConfigService({}));
    expect(() => service.uploadImage(file, 'u1')).toThrow(
      expect.objectContaining({ status: 503 }) as Error,
    );
  });
});
