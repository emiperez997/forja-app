import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';

/** Cloudinary decodifica el archivo: rechaza lo que no sea de verdad uno de estos. */
const ALLOWED_FORMATS = ['jpg', 'png', 'webp', 'gif'];
const UPLOAD_TIMEOUT_MS = 30_000;

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private readonly isConfigured: boolean;

  constructor(private config: ConfigService) {
    const credentials = {
      cloud_name: this.config.get<string>('CLOUDINARY_CLOUD_NAME'),
      api_key: this.config.get<string>('CLOUDINARY_API_KEY'),
      api_secret: this.config.get<string>('CLOUDINARY_API_SECRET'),
    };
    this.isConfigured = Object.values(credentials).every(Boolean);
    if (this.isConfigured) cloudinary.config(credentials);
    else this.logger.warn('Falta configurar Cloudinary: no se suben imágenes');
  }

  uploadImage(
    file: Express.Multer.File,
    userId: string,
  ): Promise<{ url: string }> {
    if (!this.isConfigured) {
      throw new ServiceUnavailableException(
        'La subida de imágenes no está disponible',
      );
    }

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `forja/${userId}`,
          resource_type: 'image',
          allowed_formats: ALLOWED_FORMATS,
          timeout: UPLOAD_TIMEOUT_MS,
        },
        (error, result) => {
          if (result && !error) return resolve({ url: result.secure_url });

          // el detalle queda en el log: a la respuesta no va nada de Cloudinary
          this.logger.error(
            `Cloudinary rechazó la imagen (${error?.http_code}): ${error?.message}`,
          );
          reject(
            error?.http_code === 400
              ? new UnsupportedMediaTypeException('La imagen no es válida')
              : new BadGatewayException('No se pudo subir la imagen'),
          );
        },
      );
      stream.end(file.buffer);
    });
  }
}
