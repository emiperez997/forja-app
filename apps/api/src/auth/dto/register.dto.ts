import { IsOptional, IsString } from 'class-validator';
import {
  FitsVarchar,
  IsValidEmail,
  MaxBytes,
  MinChars,
  Trim,
} from '../../common/text.validators';

/** bcrypt ignora todo lo que pase de acá. */
const BCRYPT_MAX_BYTES = 72;

export class RegisterDto {
  /**
   * AuthService lo guarda en minúsculas; necesita lo que se escribió para buscar
   * cuentas viejas. En bytes porque al pasar a minúsculas alguna letra se vuelve
   * dos, y así igual entra en la columna.
   */
  @Trim()
  @IsValidEmail('El email no es válido')
  @MaxBytes(255, 'El email es demasiado largo')
  email: string;

  @IsString()
  @MinChars(8, 'La contraseña tiene que tener 8 caracteres o más')
  @MaxBytes(BCRYPT_MAX_BYTES, 'La contraseña es demasiado larga')
  password: string;

  @IsOptional()
  @Trim()
  @IsString()
  @FitsVarchar(255)
  name?: string;
}
