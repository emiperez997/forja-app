import { Component, inject, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './login.html',
})
export class LoginComponent implements OnDestroy {
  private fb = inject(FormBuilder);
  public authService = inject(AuthService);

  form = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    // sin mínimo: hay cuentas con contraseñas más cortas que las que se piden ahora
    password: ['', Validators.required],
  });

  // al salir y no al entrar: "Tu sesión venció" se escribe antes de llegar al ingreso
  ngOnDestroy() {
    this.authService.clearError();
  }

  onSubmit() {
    if (this.form.invalid) return;
    const { email, password } = this.form.value;
    // el mensaje de error ya lo muestra authService.errorMessage
    this.authService.login(email!, password!).subscribe({ error: () => {} });
  }
}
