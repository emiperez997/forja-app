import { Component, computed, inject } from '@angular/core';
import { LucideAngularModule, X } from 'lucide-angular';
import { AuthService } from '../../core/auth.service';
import { AutosaveService } from '../../core/autosave.service';
import { ConfirmService } from '../../core/confirm.service';
import { NodesService } from '../../core/nodes.service';
import { NoticeService } from '../../core/notice.service';
import { SelectionService } from '../../core/selection.service';

/** Errores en la esquina: guardados fallidos (hasta resolverlos) y avisos breves. */
@Component({
  selector: 'app-notices',
  standalone: true,
  imports: [LucideAngularModule],
  template: `
    <div class="fixed bottom-4 right-4 z-40 w-80 space-y-2 text-sm text-ink" role="alert">
      @if (authService.loggingOut()) {
        <p class="bg-white border border-border rounded-md shadow-lg p-3">
          Guardando antes de salir…
        </p>
      }
      @for (failure of gone(); track failure.id) {
        <div class="bg-white border border-terracotta rounded-md shadow-lg p-3">
          <p>No se pudo guardar {{ nameOf(failure) }}. {{ failure.error }}</p>
          <div class="mt-2 flex gap-4">
            @if (failure.hasContent) {
              <button (click)="saveAsNew(failure.id)" class="text-terracotta hover:underline">
                Guardar como nota nueva
              </button>
            }
            <button (click)="discard(failure)" class="text-red-600 hover:underline">
              Descartar
            </button>
          </div>
        </div>
      }
      @if (retryError(); as error) {
        <div class="bg-white border border-terracotta rounded-md shadow-lg p-3">
          <p>{{ error }}</p>
          <p class="text-ink/60 mt-1">
            Lo que escribiste sigue en esta pestaña: no la cierres hasta que se guarde.
          </p>
          <button (click)="autosave.retry()" class="mt-2 text-terracotta hover:underline">
            Reintentar
          </button>
        </div>
      }
      @if (notices.message(); as message) {
        <div
          class="flex items-start justify-between gap-2 bg-white border border-border rounded-md shadow-lg p-3"
        >
          <p>{{ message }}</p>
          <button (click)="notices.close()" title="Cerrar" class="text-ink/50 hover:text-ink">
            <lucide-icon [img]="X" class="w-4 h-4" />
          </button>
        </div>
      }
    </div>
  `,
})
export class NoticesComponent {
  autosave = inject(AutosaveService);
  authService = inject(AuthService);
  notices = inject(NoticeService);
  private nodesService = inject(NodesService);
  private selectionService = inject(SelectionService);
  private confirmService = inject(ConfirmService);

  readonly X = X;

  gone = computed(() => this.autosave.failures().filter((failure) => failure.gone));

  retryError = computed(() => {
    const failures = this.autosave.failures().filter((failure) => !failure.gone);
    if (failures.length === 0) return null;
    if (failures.length > 1) return `Hay ${failures.length} elementos que no se pudieron guardar.`;
    return `No se pudo guardar ${this.nameOf(failures[0])}. ${failures[0].error}`;
  });

  nameOf(failure: { title?: string }) {
    return failure.title ? `"${failure.title}"` : 'una nota';
  }

  saveAsNew(id: string) {
    this.autosave.saveAsNew(id, (created) => {
      if (this.selectionService.selectedNode()?.id === id) this.selectionService.select(created);
      this.nodesService.forget(new Set([id]));
    });
  }

  discard(failure: { id: string; title?: string }) {
    this.confirmService.open({
      title: 'Descartar cambios',
      message: `Se va a perder lo que escribiste en ${this.nameOf(failure)}. Esta acción no se puede deshacer.`,
      confirmLabel: 'Descartar',
      danger: true,
      onConfirm: () => {
        this.autosave.discard(failure.id);
        this.nodesService.forget(new Set([failure.id]));
        this.nodesService.load(); // si era una carpeta, lo de adentro tampoco está más ahí
      },
    });
  }
}
