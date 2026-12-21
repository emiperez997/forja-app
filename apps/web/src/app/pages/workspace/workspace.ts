import { Component, OnDestroy, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  LucideAngularModule,
  Folder,
  FileText,
  Trash2,
  LogOut,
  FolderPlus,
  FilePlus,
  Search,
  Home,
} from 'lucide-angular';
import { NodesService } from '../../core/nodes.service';
import { SelectionService } from '../../core/selection.service';
import { NodeItem } from '../../core/models/node.model';
import { AuthService } from '../../core/auth.service';
import { ModalService } from '../../core/modal.service';
import { TreeComponent } from '../../components/tree/tree.component';
import { EditorComponent } from '../../components/editor/editor.component';
import { AutosaveService } from '../../core/autosave.service';

@Component({
  selector: 'app-workspace',
  standalone: true,
  imports: [CommonModule, RouterLink, LucideAngularModule, TreeComponent, EditorComponent],
  templateUrl: './workspace.html',
})
export class WorkspaceComponent implements OnInit, OnDestroy {
  readonly Folder = Folder;
  readonly FileText = FileText;
  readonly Trash2 = Trash2;
  readonly LogOut = LogOut;
  readonly FolderPlus = FolderPlus;
  readonly FilePlus = FilePlus;
  readonly Search = Search;
  readonly Home = Home;

  /** Cero o una nota: como lista, `track` recrea el panel entero al cambiar de nota. */
  openNotes = computed(() => {
    const node = this.selectionService.selectedNode();
    return node ? [node] : [];
  });

  /** El título tal cual se está escribiendo: mientras tanto nada reescribe el campo. */
  private typedTitle = signal<{ id: string; value: string } | null>(null);

  constructor(
    public nodesService: NodesService,
    public selectionService: SelectionService,
    public authService: AuthService,
    public autosave: AutosaveService,
    private modalService: ModalService,
  ) {}

  ngOnInit() {
    this.nodesService.load();
  }

  ngOnDestroy() {
    this.autosave.flush();
    this.nodesService.search(''); // el campo de búsqueda vuelve vacío
  }

  titleValue(node: NodeItem): string {
    const typed = this.typedTitle();
    return typed?.id === node.id ? typed.value : this.autosave.titleOf(node);
  }

  onTitleInput(node: NodeItem, value: string) {
    this.typedTitle.set({ id: node.id, value });
    this.autosave.editTitle(node, value);
  }

  onTitleBlur(node: NodeItem) {
    this.typedTitle.set(null);
    this.autosave.flush(node.id);
  }

  onDropToRoot(event: DragEvent) {
    event.preventDefault();
    const draggedId = event.dataTransfer?.getData('text/plain');
    if (draggedId) this.nodesService.move(draggedId, null);
  }

  createRootFolder() {
    this.modalService.open({
      title: 'Nueva carpeta',
      placeholder: 'Nombre de la carpeta',
      confirmLabel: 'Crear',
      onConfirm: (title) => this.nodesService.create('folder', title),
    });
  }

  createRootNote() {
    this.modalService.open({
      title: 'Nueva nota',
      placeholder: 'Título de la nota',
      confirmLabel: 'Crear',
      onConfirm: (title) => this.nodesService.create('note', title),
    });
  }
}
