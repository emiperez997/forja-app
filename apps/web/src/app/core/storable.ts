/** Lo que Postgres no puede guardar: el carácter NUL y la mitad suelta de un emoji. */
const UNSTORABLE = /\0|\p{Surrogate}/gu;

/**
 * Saca de un texto, o de los textos de un JSON, lo que la API rechazaría. Puede
 * llegar en algo pegado y no se ve: si se mandara, la nota no se guardaría nunca.
 */
export function storable<T>(value: T): T {
  if (typeof value === 'string') return value.replace(UNSTORABLE, '') as T;
  if (Array.isArray(value)) return value.map((item) => storable(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, storable(child)]),
    ) as T;
  }
  return value;
}
