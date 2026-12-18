import { Component, inject } from '@angular/core';
import { AsyncPipe, NgFor } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService, CartService, SignalRService, ToastService } from './core/services';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, AsyncPipe, NgFor, LucideAngularModule],
  template: `
    <router-outlet />
    <div class="toasts" aria-live="polite">
      <div *ngFor="let message of toast.messages$ | async" class="toast" [class]="message.type">
        <lucide-icon [name]="message.type === 'success' ? 'check-circle-2' : message.type === 'error' ? 'circle-alert' : 'info'" size="19" />
        <span>{{message.message}}</span><button class="icon-button" aria-label="Dismiss" (click)="toast.dismiss(message.id)"><lucide-icon name="x" size="16" /></button>
      </div>
    </div>`
})
export class AppComponent {
  readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly cart = inject(CartService);
  private readonly signalr = inject(SignalRService);
  constructor() {
    this.auth.user$.subscribe(user => {
      if (user && this.auth.isAuthenticated) {
        this.cart.load();
        void this.signalr.connect();
      } else if (this.signalr.getConnectionStatus() !== 'Disconnected') {
        void this.signalr.disconnect();
      }
    });
  }
}
