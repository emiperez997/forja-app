import {
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { IsStorableJson } from './is-storable-json.decorator';
import { IsTitle } from './is-title.decorator';

/** Los extremos de un integer de Postgres. */
const MIN_INTEGER = -(2 ** 31);
const MAX_INTEGER = 2 ** 31 - 1;

/** Con IsOptional un null pasaría de largo, y la columna no lo acepta. */
const IfSent = () => ValidateIf((_, value) => value !== undefined);

export class UpdateNodeDto {
  @IfSent()
  @IsTitle()
  title?: string;

  @IsOptional()
  @IsStorableJson()
  content?: unknown;

  @ValidateIf((_, value) => value !== null)
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @IfSent()
  @IsInt()
  @Min(MIN_INTEGER)
  @Max(MAX_INTEGER)
  position?: number;
}
