import { DrizzleQueryError } from 'drizzle-orm';
import { describeDatabaseError } from './database-error';

const withCode = (code: string, message = 'read de clave-privada') =>
  Object.assign(new Error(message), { code });

describe('describeDatabaseError', () => {
  it.each([
    ['ECONNRESET', withCode('ECONNRESET')],
    ['CONNECTION_TERMINATED', new Error('Connection terminated unexpectedly')],
    ['CONNECTION_TIMEOUT', new Error('timeout expired')],
  ])('en una consulta con la conexión cortada informa %s', (code, cause) => {
    const error = new DrizzleQueryError('select 1', ['clave-privada'], cause);
    const described = describeDatabaseError(error);
    expect(described?.summary).toContain(`code=${code}`);
    expect(JSON.stringify(described)).not.toContain('clave-privada');
  });

  it('reconoce una conexión cortada que Drizzle no envolvió', () => {
    const error = new Error('Connection terminated due to connection timeout');
    expect(describeDatabaseError(error)?.summary).toContain(
      'code=CONNECTION_TIMEOUT',
    );
  });

  it('no se mete con los demás errores', () => {
    expect(describeDatabaseError(new Error('otra cosa'))).toBeNull();
    expect(describeDatabaseError(withCode('ENOENT'))).toBeNull();
    expect(describeDatabaseError('texto')).toBeNull();
    expect(describeDatabaseError(undefined)).toBeNull();
  });
});
