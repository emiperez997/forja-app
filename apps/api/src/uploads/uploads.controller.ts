import {
  BadRequestException,
  Controller,
  Post,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { minutes, Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { isRasterImage } from './image-type';
import { UploadsService } from './uploads.service';

const MAX_SIZE_BYTES = 5 * 1024 * 1024;

@UseGuards(JwtAuthGuard, RateLimitGuard)
@Controller('uploads')
export class UploadsController {
  constructor(private uploadsService: UploadsService) {}

  @Throttle({ default: { limit: 30, ttl: minutes(1) } })
  @Post('image')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_SIZE_BYTES, files: 1, fields: 5 },
    }),
  )
  async uploadImage(
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: { userId: string },
  ) {
    if (!file) throw new BadRequestException('No se envió ningún archivo');
    if (!isRasterImage(file.buffer)) {
      throw new UnsupportedMediaTypeException(
        'El archivo tiene que ser una imagen JPG, PNG, WebP o GIF',
      );
    }
    return this.uploadsService.uploadImage(file, user.userId);
  }
}
