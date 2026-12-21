import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { eq, or, sql } from 'drizzle-orm';

import { users } from '../db/schema';
import { DB_PROVIDER, type DrizzleDB } from '../db/db.module';

const BCRYPT_ROUNDS = 10;

@Injectable()
export class AuthService {
  /** Se compara contra este hash si el email no existe, para tardar lo mismo. */
  private readonly unknownUserHash = bcrypt.hash(randomUUID(), BCRYPT_ROUNDS);

  constructor(
    @Inject(DB_PROVIDER) private db: DrizzleDB,
    private jwtService: JwtService,
  ) {}

  async register(typedEmail: string, password: string, name?: string) {
    // la restricción de la base distingue mayúsculas, y hay cuentas viejas con ellas
    const [existing] = await this.findByEmail(typedEmail);
    if (existing) throw this.duplicateEmail();

    const email = typedEmail.toLowerCase();
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const [user] = await this.db
      .insert(users)
      .values({ email, passwordHash, name: name || null })
      .onConflictDoNothing({ target: users.email })
      .returning();
    // otro registro con el mismo email ganó la carrera
    if (!user) throw this.duplicateEmail();
    return this.buildToken(user);
  }

  async login(email: string, password: string) {
    const candidates = await this.findByEmail(email);
    if (candidates.length === 0) {
      await bcrypt.compare(password, await this.unknownUserHash);
    }

    // Antes se podían crear dos cuentas que solo difieren en mayúsculas: gana la
    // que coincide exacto con lo que se escribió, y si no la otra.
    candidates.sort(
      (a, b) => Number(b.email === email) - Number(a.email === email),
    );
    for (const user of candidates) {
      if (await bcrypt.compare(password, user.passwordHash)) {
        return this.buildToken(user);
      }
    }
    throw new UnauthorizedException('Credenciales inválidas');
  }

  /**
   * Sin distinguir mayúsculas, y además tal cual se escribió: JS y Postgres no
   * pasan igual a minúsculas letras como İ o la Σ final, y una cuenta vieja puede
   * tenerlas. Por eso `email` llega acá sin tocar.
   */
  private findByEmail(email: string) {
    return this.db
      .select()
      .from(users)
      .where(
        or(
          eq(users.email, email),
          eq(sql`lower(${users.email})`, email.toLowerCase()),
          eq(sql`lower(${users.email})`, sql`lower(${email})`),
        ),
      );
  }

  private duplicateEmail() {
    return new ConflictException('Ese email ya está registrado');
  }

  private buildToken(user: { id: string; email: string }) {
    const payload = { sub: user.id, email: user.email };
    return { accessToken: this.jwtService.sign(payload) };
  }
}
