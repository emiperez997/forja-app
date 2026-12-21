import { Injectable, signal } from '@angular/core';

const VISIBLE_MS = 8000;

/** Avisos breves de que algo falló. Se muestran de a uno. */
@Injectable({ providedIn: 'root' })
export class NoticeService {
  message = signal<string | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  show(message: string) {
    clearTimeout(this.timer);
    this.message.set(message);
    this.timer = setTimeout(() => this.close(), VISIBLE_MS);
  }

  close() {
    clearTimeout(this.timer);
    this.message.set(null);
  }
}
