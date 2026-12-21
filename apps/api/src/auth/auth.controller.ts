import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { minutes, Throttle } from '@nestjs/throttler';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

@UseGuards(RateLimitGuard)
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Throttle({ default: { limit: 10, ttl: minutes(10) } })
  @Post('register')
  register(@Body() body: RegisterDto) {
    return this.authService.register(body.email, body.password, body.name);
  }

  @Throttle({ default: { limit: 10, ttl: minutes(1) } })
  @Post('login')
  login(@Body() body: LoginDto) {
    return this.authService.login(body.email, body.password);
  }
}
