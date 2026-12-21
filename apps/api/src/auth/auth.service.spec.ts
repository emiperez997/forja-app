import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { DB_PROVIDER } from '../db/db.module';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const where = jest.fn();
  const db = { select: () => ({ from: () => ({ where }) }) };
  const jwt = new JwtService({ secret: 'secreto-solo-para-tests' });
  let service: AuthService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: DB_PROVIDER, useValue: db },
        { provide: JwtService, useValue: jwt },
      ],
    }).compile();
    service = module.get(AuthService);
    where.mockResolvedValue([
      {
        id: 'u1',
        email: 'a@test.com',
        passwordHash: await bcrypt.hash('secreta', 4),
      },
    ]);
  });

  it('devuelve un token del usuario si la contraseña es correcta', async () => {
    const { accessToken } = await service.login('a@test.com', 'secreta');
    expect(jwt.verify(accessToken)).toMatchObject({
      sub: 'u1',
      email: 'a@test.com',
    });
  });

  it('rechaza una contraseña incorrecta', async () => {
    await expect(service.login('a@test.com', 'otra')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rechaza un usuario que no existe', async () => {
    where.mockResolvedValue([]);
    await expect(service.login('x@test.com', 'secreta')).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
