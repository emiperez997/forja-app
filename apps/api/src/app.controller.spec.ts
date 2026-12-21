import { AppController } from './app.controller';

describe('AppController', () => {
  it('responde pong', () => {
    expect(new AppController().getHello()).toBe('pong');
  });
});
