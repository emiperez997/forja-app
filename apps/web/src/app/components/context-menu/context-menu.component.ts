import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, FilePlus, FolderPlus, Pencil, Trash2 } from 'lucide-angular';
import { ContextMenuService, ContextMenuState } from '../../core/context-menu.service';
import { NodesService } from '../../core/nodes.service';
import { ModalService } from '../../core/modal.service';
import { ConfirmService } from '../../core/confirm.service';
import { SelectionService } from '../../core/selection.service';
import { AutosaveService } from '../../core/autosave.service';

@Component({
  selector: 'app-context-menu',
  standalone: true,
  imports: [CommonModule, LucideAngularModule],
  template: `
    @if (menu.state(); as state) {
      <div
        class="fixed inset-0 z-40"
        (click)="menu.close()"
        (contextmenu)="$event.preventDefault(); menu.close()"
      ></div>
      <div
        class="fixed z-50 bg-white border border-border rounded-md shadow-lg py-1 text-sm min-w-[190px]"
        [style.left.px]="state.x"
        [style.top.px]="state.y"
      >
        @if (state.node.type === 'folder') {
          <button
            (click)="newNoteInside(state)"
            class="w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-border/50"
          >
            <lucide-icon [img]="FilePlus" class="w-3.5 h-3.5" /> Nueva nota adentro
          </button>
          <button
            (click)="newFolderInside(state)"
            class="w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-border/50"
          >
            <lucide-icon [img]="FolderPlus" class="w-3.5 h-3.5" /> Nueva carpeta adentro
          </button>
          <div class="border-t border-border my-1"></div>
        }
        <button
          (click)="rename(state)"
          class="w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-border/50"
        >
          <lucide-icon [img]="Pencil" class="w-3.5 h-3.5" /> Renombrar
        </button>
        <button
          (click)="remove(state)"
          class="w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-red-50 text-red-600"
        >
          <lucide-icon [img]="Trash2" class="w-3.5 h-3.5" /> Eliminar
        </button>
      </div>
    }
  `,
})
export class ContextMenuComponent {
  menu = inject(ContextMenuService);
  private nodesService = inject(NodesService);
  private modalService = inject(ModalService);
  private confirmService = inject(ConfirmService);
  private selectionService = inject(SelectionService);
  private autosave = inject(AutosaveService);

  readonly FilePlus = FilePlus;
  readonly FolderPlus = FolderPlus;
  readonly Pencil = Pencil;
  readonly Trash2 = Trash2;

  newNoteInside(state: { node: { id: string } }) {
    this.menu.close();
    this.modalService.open({
      title: 'Nueva nota',
      placeholder: 'Título de la nota',
      confirmLabel: 'Crear',
      onConfirm: (title) => this.nodesService.create('note', title, state.node.id),
    });
  }

  newFolderInside(state: { node: { id: string } }) {
    this.menu.close();
    this.modalService.open({
      title: 'Nueva carpeta',
      placeholder: 'Nombre de la carpeta',
      confirmLabel: 'Crear',
      onConfirm: (title) => this.nodesService.create('folder', title, state.node.id),
    });
  }

  rename(state: ContextMenuState) {
    this.menu.close();
    this.modalService.open({
      title: 'Renombrar',
      placeholder: 'Nuevo nombre',
      initialValue: this.autosave.titleOf(this.current(state)),
      confirmLabel: 'Guardar',
      onConfirm: (title) => this.autosave.rename(this.current(state), title),
    });
  }

  remove(state: ContextMenuState) {
    this.menu.close();
    const isFolder = state.node.type === 'folder';
    const title = this.autosave.titleOf(this.current(state));

    this.confirmService.open({
      title: isFolder ? 'Eliminar carpeta' : 'Eliminar nota',
      message: isFolder
        ? `"${title}" y todo lo que tiene adentro van a ir a la papelera. Desde ahí los podés restaurar.`
        : `"${title}" va a ir a la papelera. Desde ahí la podés restaurar.`,
      confirmLabel: 'Mover a la papelera',
      danger: true,
      onConfirm: () =>
        this.nodesService.remove(state.node.id, (removed) => this.selectionService.clear(removed)),
    });
  }

  /** El menú guarda el nodo de cuando se abrió: el título pudo cambiar desde entonces. */
  private current({ node }: ContextMenuState) {
    return this.nodesService.byId(node.id) ?? node;
  }
}
