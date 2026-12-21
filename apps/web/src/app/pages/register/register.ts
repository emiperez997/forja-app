import { Component, inject, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { storable } from '../../core/storable';
import {
  MIN_PASSWORD_LENGTH,
  newEmailValidators,
  newPasswordValidators,
} from '../../core/auth-validators';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './register.html',
})
export class RegisterComponent implements OnDestroy {
  private fb = inject(FormBuilder);
  public authService = inject(AuthService);

  readonly minLength = MIN_PASSWORD_LENGTH;

  form = this.fb.group({
    name: [''],
    email: ['', newEmailValidators],
    password: ['', newPasswordValidators],
  });

  ngOnDestroy() {
    this.authService.clearError();
  }

  onSubmit() {
    if (this.form.invalid) return;
    const { name, email, password } = this.form.value;
    // el mensaje de error ya lo muestra authService.errorMessage
    this.authService
      .register(email!, password!, storable(name)?.trim() || undefined)
      .subscribe({ error: () => {} });
  }
}
