import { Component, Input, inject } from '@angular/core';
import { NgIf } from '@angular/common';
import { AbstractControl, FormBuilder, FormControl, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService, ToastService } from '../core/services';
import { User } from '../core/models';
import { finalize } from 'rxjs';

@Component({
  selector: 'app-auth-brand', standalone: true, imports: [LucideAngularModule],
  template: `
    <div class="auth-branding">
      <a class="brand auth-logo" href="/login"><span class="brand-mark"><lucide-icon name="shopping-bag" size="28" /></span> Shop<span>Ease</span></a>
      <p class="auth-subtitle">Resilient E-Commerce<br>Notification System</p>
      <h2>Shop Smart. <span>Stay Informed.</span></h2>
      <div class="auth-art" aria-hidden="true"><div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div><div class="art-bag"><lucide-icon name="shopping-bag" size="110" /></div><div class="art-bell"><lucide-icon name="bell" size="33" /></div><div class="art-cart"><lucide-icon name="shopping-cart" size="90" /></div></div>
      <div class="auth-features"><span><lucide-icon name="shield-check" size="19" /> Reliable notifications</span><span><lucide-icon name="zap" size="19" /> Real-time updates</span></div>
    </div>`
})
export class AuthBrandComponent {}

@Component({
  selector: 'app-role-selector', standalone: true, imports: [ReactiveFormsModule, LucideAngularModule],
  template: `
    <fieldset class="role-cards">
      <legend>Select Role</legend>
      <div class="role-options">
        <label class="role-option">
          <input type="radio" name="role" value="customer" [formControl]="control">
          <span class="role-card"><lucide-icon name="user-round" size="28" /><strong>Customer</strong><small>Shop &amp; Explore</small><lucide-icon class="role-check" name="check-circle-2" size="18" /></span>
        </label>
        <label class="role-option">
          <input type="radio" name="role" value="admin" [formControl]="control">
          <span class="role-card"><lucide-icon name="shield-check" size="28" /><strong>Admin</strong><small>Manage &amp; Monitor</small><lucide-icon class="role-check" name="check-circle-2" size="18" /></span>
        </label>
      </div>
    </fieldset>`
})
export class RoleSelectorComponent {
  @Input({ required: true }) control!: FormControl<User['role']>;
}

@Component({
  standalone: true, imports: [NgIf, ReactiveFormsModule, RouterLink, LucideAngularModule, AuthBrandComponent, RoleSelectorComponent],
  template: `
    <div class="auth-page"><app-auth-brand /><section class="auth-card">
      <div class="auth-heading"><span class="eyebrow">{{form.controls.role.value === 'admin' ? 'ADMIN PORTAL' : 'WELCOME TO SHOPEASE'}}</span><h1>Login</h1><p>Welcome back! Please enter your details.</p></div>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <app-role-selector [control]="form.controls.role" />
        <p class="role-hint">Your account's assigned role determines access; selecting Admin does not grant it.</p>
        <label for="email">Email Address</label><div class="input-icon"><lucide-icon name="mail" size="18" /><input id="email" type="email" formControlName="email" placeholder="you@example.com" autocomplete="email"></div>
        <small class="error" *ngIf="form.controls.email.touched && form.controls.email.invalid">Enter a valid email address.</small>
        <label for="password">Password</label><div class="input-icon"><lucide-icon name="lock-keyhole" size="18" /><input id="password" type="password" formControlName="password" placeholder="Enter your password" autocomplete="current-password"></div>
        <small class="error" *ngIf="form.controls.password.touched && form.controls.password.invalid">Password is required.</small>
        <label class="checkbox"><input type="checkbox" formControlName="remember"> Remember me</label>
        <p class="form-error" *ngIf="error" role="alert">{{error}}</p>
        <button class="btn primary full" type="submit" [disabled]="loading">{{loading ? 'Signing in...' : 'Login'}} <lucide-icon name="arrow-right" size="18" /></button>
      </form>
      <p class="auth-footer">Don't have an account? <a routerLink="/register">Register</a></p>
      <p class="demo-hint">Use the configured development account credentials.</p>
    </section></div>`
})
export class LoginComponent {
  private readonly fb = inject(FormBuilder); private readonly auth = inject(AuthService);
  private readonly router = inject(Router); private readonly route = inject(ActivatedRoute);
  adminPage = !!this.route.snapshot.data['admin'];
  readonly form = this.fb.nonNullable.group({ email: ['', [Validators.required, Validators.email]], password: ['', Validators.required], role: [this.adminPage ? 'admin' as const : 'customer' as 'customer' | 'admin'], remember: [true] });
  loading = false; error = '';
  submit(): void {
    if (this.loading) return;
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.error = ''; this.loading = true;
    const value = this.form.getRawValue();
    this.auth.login(value.email, value.password, value.remember).pipe(finalize(() => this.loading = false)).subscribe({
      next: user => {
        void this.router.navigate([user.role === 'admin' ? '/admin/dashboard' : '/home'])
          .then(navigated => {
            if (!navigated) this.error = 'Sign-in succeeded, but navigation was cancelled. Please try again.';
          })
          .catch(() => this.error = 'Sign-in succeeded, but the page could not be loaded. Please try again.');
      },
      error: (error: Error) => { this.error = error.message; }
    });
  }
}

function passwordsMatch(control: AbstractControl): ValidationErrors | null {
  return control.get('password')?.value === control.get('confirmPassword')?.value ? null : { mismatch: true };
}

@Component({
  standalone: true, imports: [NgIf, ReactiveFormsModule, RouterLink, LucideAngularModule, AuthBrandComponent, RoleSelectorComponent],
  template: `
    <div class="auth-page"><app-auth-brand /><section class="auth-card register-card">
      <div class="auth-heading"><span class="eyebrow">JOIN SHOPEASE</span><h1>Register</h1><p>Create your account</p></div>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <app-role-selector [control]="form.controls.role" />
        <p class="role-hint">Select an account role to continue.</p>
        <label for="name">Full Name</label><div class="input-icon"><lucide-icon name="user" size="18" /><input id="name" formControlName="name" placeholder="Full name" autocomplete="name"></div>
        <small class="error" *ngIf="form.controls.name.touched && form.controls.name.invalid">Name is required.</small>
        <label for="email">Email Address</label><div class="input-icon"><lucide-icon name="mail" size="18" /><input id="email" type="email" formControlName="email" placeholder="Email address" autocomplete="email"></div>
        <small class="error" *ngIf="form.controls.email.touched && form.controls.email.invalid">Enter a valid email address.</small>
        <label for="phone">Phone Number</label><div class="input-icon"><lucide-icon name="phone" size="18" /><input id="phone" type="tel" formControlName="phone" placeholder="Phone number" autocomplete="tel"></div>
        <small class="error" *ngIf="form.controls.phone.touched && form.controls.phone.invalid">Enter a valid phone number (10–15 digits).</small>
        <label for="password">Password</label><div class="input-icon"><lucide-icon name="lock-keyhole" size="18" /><input id="password" type="password" formControlName="password" placeholder="Password" autocomplete="new-password"></div>
        <small class="error" *ngIf="form.controls.password.touched && form.controls.password.invalid">Use at least 8 characters.</small>
        <label for="confirm">Confirm Password</label><div class="input-icon"><lucide-icon name="shield-check" size="18" /><input id="confirm" type="password" formControlName="confirmPassword" placeholder="Confirm password" autocomplete="new-password"></div>
        <small class="error" *ngIf="form.controls.confirmPassword.touched && (form.hasError('mismatch') || form.controls.confirmPassword.invalid)">Passwords must match.</small>
        <p class="form-error" *ngIf="error" role="alert">{{error}}</p><p class="form-success" *ngIf="success" role="status">Account created. Redirecting to login...</p>
        <button class="btn primary full" [disabled]="loading || success" type="submit">{{loading ? 'Creating account...' : 'Create Account'}} <lucide-icon name="arrow-right" size="18" /></button>
      </form>
      <p class="auth-footer">Already have an account? <a routerLink="/login">Login</a></p>
    </section></div>`
})
export class RegisterComponent {
  private readonly fb = inject(FormBuilder); private readonly auth = inject(AuthService);
  private readonly router = inject(Router); private readonly toast = inject(ToastService);
  readonly form = this.fb.nonNullable.group({
    role: ['customer' as User['role'], Validators.required],
    name: ['', Validators.required], email: ['', [Validators.required, Validators.email]],
    phone: ['', [Validators.required, Validators.pattern(/^\+?[0-9\s-]{10,18}$/)]],
    password: ['', [Validators.required, Validators.minLength(8)]], confirmPassword: ['', Validators.required]
  }, { validators: passwordsMatch });
  loading = false; success = false; error = '';
  submit(): void {
    if (this.loading || this.success) return;
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.loading = true; this.error = '';
    const { name, email, phone, password, role } = this.form.getRawValue();
    this.auth.register({ name, email, phone, role }, password).subscribe({
      next: () => { this.loading = false; this.success = true; this.toast.show('Account created successfully', 'success'); setTimeout(() => void this.router.navigate(['/login']), 1200); },
      error: (error: Error) => { this.loading = false; this.error = error.message; }
    });
  }
}
