import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ModalComponent } from './components/modal/modal.component';
import { ContextMenuComponent } from './components/context-menu/context-menu.component';
import { ConfirmModalComponent } from './components/confirm-modal/confirm-modal.component';
import { NoticesComponent } from './components/notices/notices.component';
import { AutosaveService } from './core/autosave.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    RouterOutlet,
    ModalComponent,
    ContextMenuComponent,
    ConfirmModalComponent,
    NoticesComponent,
  ],
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  template: `
    <router-outlet />
    <app-modal />
    <app-context-menu />
    <app-confirm-modal />
    <app-notices />
  `,
})
export class App {
  private autosave = inject(AutosaveService);

  /** Al cerrar la pestaña intenta guardar y, si falta algo, el navegador avisa. */
  onBeforeUnload(event: Event) {
    if (!this.autosave.hasAnyUnsaved()) return;
    this.autosave.flush();
    event.preventDefault();
  }
}
