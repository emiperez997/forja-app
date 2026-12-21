import { Test } from '@nestjs/testing';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  const authService = {
    register: jest.fn().mockResolvedValue({ accessToken: 'r' }),
    login: jest.fn().mockResolvedValue({ accessToken: 'l' }),
  };
  let controller: AuthController;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    })
      .overrideGuard(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(AuthController);
  });

  it('registra con los datos del body', async () => {
    const body = { email: 'a@test.com', password: 'secreta', name: 'Ana' };
    await expect(controller.register(body)).resolves.toEqual({
      accessToken: 'r',
    });
    expect(authService.register).toHaveBeenCalledWith(
      'a@test.com',
      'secreta',
      'Ana',
    );
  });

  it('inicia sesión con los datos del body', async () => {
    const body = { email: 'a@test.com', password: 'secreta' };
    await expect(controller.login(body)).resolves.toEqual({ accessToken: 'l' });
    expect(authService.login).toHaveBeenCalledWith('a@test.com', 'secreta');
  });
});
