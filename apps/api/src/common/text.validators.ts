import { Transform } from 'class-transformer';
import { isEmail, ValidateBy } from 'class-validator';

/** Recorta el texto. Lo que no es texto pasa igual, para que lo rechace IsString. */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

/** Postgres no acepta el carácter NUL, ni la mitad suelta de un emoji en un jsonb. */
export const isStorableText = (text: string) =>
  !text.includes('\0') && !/\p{Surrogate}/u.test(text);

const textRule = (
  name: string,
  isValid: (text: string) => boolean,
  message: string,
) =>
  ValidateBy({
    name,
    validator: {
      validate: (value) => typeof value === 'string' && isValid(value),
      defaultMessage: () => message,
    },
  });

/** Como los cuenta Postgres, y la web: un emoji simple es uno. */
const countChars = (text: string) => Array.from(text).length;

/**
 * Texto que entra en una columna varchar. MaxLength no sirve: no cuenta los
 * selectores de emoji.
 */
export const FitsVarchar = (
  max: number,
  message = `$property admite hasta ${max} caracteres`,
) =>
  textRule(
    'fitsVarchar',
    (text) => countChars(text) <= max && isStorableText(text),
    message,
  );

/** IsEmail lanza una excepción, en vez de rechazarlo, si hay medio emoji suelto. */
export const IsValidEmail = (message: string) =>
  textRule(
    'isValidEmail',
    (text) => isStorableText(text) && isEmail(text),
    message,
  );

export const MinChars = (min: number, message: string) =>
  textRule('minChars', (text) => countChars(text) >= min, message);

/** Largo máximo en bytes de UTF-8: una ñ ocupa 2 y un emoji, 4 o más. */
export const MaxBytes = (max: number, message: string) =>
  textRule('maxBytes', (text) => Buffer.byteLength(text) <= max, message);
