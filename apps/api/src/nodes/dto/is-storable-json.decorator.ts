import { ValidateBy } from 'class-validator';
import { isStorableText } from '../../common/text.validators';

/** Recorre con una pila propia: un JSON muy anidado no desborda la del proceso. */
function isStorable(root: unknown): boolean {
  const pending = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === 'string') {
      if (!isStorableText(value)) return false;
    } else if (Array.isArray(value)) {
      for (const child of value) pending.push(child);
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (!isStorableText(key)) return false;
        pending.push(child);
      }
    }
  }
  return true;
}

export const IsStorableJson = () =>
  ValidateBy({
    name: 'isStorableJson',
    validator: {
      validate: isStorable,
      defaultMessage: () =>
        '$property tiene caracteres que no se pueden guardar',
    },
  });
