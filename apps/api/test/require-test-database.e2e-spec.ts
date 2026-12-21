import { isSameDatabase } from './require-test-database';

describe('isSameDatabase', () => {
  it.each([
    ['postgresql://a@localhost:5432/foja', 'postgresql://b@127.0.0.1/foja'],
    ['postgres://localhost/foja', 'postgresql://[::1]:5432/foja'],
    ['postgresql://LOCALHOST/foja', 'postgresql://127.0.0.2/foja?ssl=1'],
    [
      'postgresql://DB.example.com/foja',
      'postgresql://db.example.com:5432/foja',
    ],
  ])('%s y %s son la misma', (a, b) => {
    expect(isSameDatabase(a, b)).toBe(true);
  });

  it.each([
    ['postgresql://localhost/foja', 'postgresql://localhost/postgres'],
    ['postgresql://localhost:5433/foja', 'postgresql://localhost/foja'],
    ['postgresql://db.example.com/foja', 'postgresql://localhost/foja'],
  ])('%s y %s son distintas', (a, b) => {
    expect(isSameDatabase(a, b)).toBe(false);
  });
});
