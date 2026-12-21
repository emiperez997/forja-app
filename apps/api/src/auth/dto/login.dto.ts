import { IsNotEmpty, IsString } from 'class-validator';
import { FitsVarchar, Trim } from '../../common/text.validators';

/**
 * No exige lo mismo que el registro: hay cuentas anteriores a esas reglas, con
 * contraseñas más cortas y emails que hoy no se aceptarían.
 */
export class LoginDto {
  @Trim()
  @IsNotEmpty({ message: 'Falta el email' })
  @FitsVarchar(255)
  email: string;

  @IsString()
  @IsNotEmpty({ message: 'Falta la contraseña' })
  password: string;
}
