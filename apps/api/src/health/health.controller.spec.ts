import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('informa que está ok con una fecha válida', () => {
    const { status, timestamp } = new HealthController().check();
    expect(status).toBe('ok');
    expect(new Date(timestamp).toISOString()).toBe(timestamp);
  });
});
