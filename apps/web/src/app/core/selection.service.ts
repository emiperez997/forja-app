import { Injectable, computed, inject, signal } from '@angular/core';
import { AutosaveService } from './autosave.service';
import { NodesService } from './nodes.service';

@Injectable({ providedIn: 'root' })
export class SelectionService {
  private nodesService = inject(NodesService);
  private autosave = inject(AutosaveService);

  private selectedId = signal<string | null>(null);

  /** Siempre sale del estado de NodesService, para no guardar una copia vieja. */
  selectedNode = computed(() => {
    const id = this.selectedId();
    return id ? (this.nodesService.byId(id) ?? null) : null;
  });

  /** Abre una nota. Las carpetas no tienen contenido para mostrar. */
  select(node: { id: string; type: 'folder' | 'note' }) {
    if (node.type !== 'note') return;
    const previous = this.selectedId();
    if (previous && previous !== node.id) this.autosave.flush(previous);
    this.selectedId.set(node.id);
  }

  /** Con `ids`, solo si la nota abierta es una de esas. */
  clear(ids?: ReadonlySet<string>) {
    const id = this.selectedId();
    if (!ids || (id && ids.has(id))) this.selectedId.set(null);
  }
}
