import { applyDecorators } from '@nestjs/common';
import { IsNotEmpty, IsString } from 'class-validator';
import { FitsVarchar, Trim } from '../../common/text.validators';

/**
 * Un título vacío no se podría ver ni clickear en el árbol. La web ya manda
 * "Sin título" en ese caso, así que acá se rechaza.
 */
export const IsTitle = () =>
  applyDecorators(
    Trim(),
    IsString(),
    IsNotEmpty({ message: 'El título no puede estar vacío' }),
    FitsVarchar(255, 'El título admite hasta 255 caracteres, sin NUL'),
  );
