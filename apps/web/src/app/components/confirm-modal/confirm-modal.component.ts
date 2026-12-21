import { Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ConfirmConfig, ConfirmService } from '../../core/confirm.service';

@Component({
  selector: 'app-confirm-modal',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (confirmService.config(); as config) {
      <div
        class="fixed inset-0 bg-ink/30 flex items-center justify-center z-50"
        (click)="confirmService.close()"
      >
        <div
          #dialog
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
          aria-describedby="confirm-message"
          tabindex="-1"
          class="bg-white rounded-lg shadow-lg w-full max-w-sm p-5 focus:outline-none"
          (click)="$event.stopPropagation()"
          (keydown.escape)="confirmService.close()"
          (keydown.tab)="keepFocusInside($event)"
          (keydown.shift.tab)="keepFocusInside($event)"
        >
          <h3 id="confirm-title" class="font-serif text-lg text-ink mb-2">{{ config.title }}</h3>
          <p id="confirm-message" class="text-sm text-ink/70 mb-5">{{ config.message }}</p>
          <div class="flex justify-end gap-2">
            <button
              #cancel
              (click)="confirmService.close()"
              class="px-3 py-1.5 text-sm rounded-md text-ink/60 hover:bg-border/50 transition"
            >
              Cancelar
            </button>
            <button
              #accept
              (click)="confirm(config)"
              class="px-3 py-1.5 text-sm rounded-md text-white transition"
              [class.bg-terracotta]="!config.danger"
              [class.bg-red-600]="config.danger"
              [class.hover:opacity-90]="true"
            >
              {{ config.confirmLabel || 'Confirmar' }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ConfirmModalComponent {
  confirmService = inject(ConfirmService);

  private dialog = viewChild<ElementRef<HTMLElement>>('dialog');
  private cancel = viewChild<ElementRef<HTMLElement>>('cancel');
  private accept = viewChild<ElementRef<HTMLElement>>('accept');
  private openedFrom: HTMLElement | null = null;

  constructor() {
    // Al abrir, el foco va a "Cancelar", la opción que no destruye nada; al cerrar
    // vuelve a donde estaba.
    effect(() => {
      const cancel = this.cancel()?.nativeElement;
      if (cancel) {
        this.openedFrom = document.activeElement as HTMLElement | null;
        cancel.focus();
      } else {
        this.openedFrom?.focus();
        this.openedFrom = null;
      }
    });
  }

  confirm(config: ConfirmConfig | { onConfirm: () => void }) {
    config.onConfirm();
    this.confirmService.close();
  }

  /** Tab da la vuelta entre los botones en vez de irse a la página de atrás. */
  keepFocusInside(event: Event) {
    const { shiftKey, target } = event as KeyboardEvent;
    const cancel = this.cancel()!.nativeElement;
    const accept = this.accept()!.nativeElement;
    const isLeaving = shiftKey
      ? target === cancel || target === this.dialog()!.nativeElement
      : target === accept;
    if (!isLeaving) return;
    event.preventDefault();
    (shiftKey ? accept : cancel).focus();
  }
}
