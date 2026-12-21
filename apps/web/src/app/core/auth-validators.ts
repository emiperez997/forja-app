import { AbstractControl, ValidationErrors, Validators } from '@angular/forms';

/** Lo mismo que exige la API al registrarse (register.dto.ts). */
export const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 72;

/** Validators.minLength cuenta cada emoji como dos, y la API como uno. */
function minChars(control: AbstractControl<string | null>): ValidationErrors | null {
  return Array.from(control.value ?? '').length < MIN_PASSWORD_LENGTH ? { minChars: true } : null;
}

/** El máximo es en bytes, no en caracteres: una ñ ocupa 2 y un emoji, 4 o más. */
function maxBytes(control: AbstractControl<string | null>): ValidationErrors | null {
  const bytes = new TextEncoder().encode(control.value ?? '').length;
  return bytes > MAX_PASSWORD_BYTES ? { maxBytes: true } : null;
}

export const newPasswordValidators = [Validators.required, minChars, maxBytes];

/** Validators.email acepta "ana@casa", sin dominio completo; la API no. */
export const newEmailValidators = [
  Validators.required,
  Validators.email,
  Validators.pattern(/\.[^.\s]{2,}$/),
  Validators.maxLength(255),
];
