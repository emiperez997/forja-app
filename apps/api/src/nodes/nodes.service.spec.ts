import { Test } from '@nestjs/testing';
import { DB_PROVIDER } from '../db/db.module';
import { NodesService } from './nodes.service';

// Las reglas que dependen de SQL (papelera, movimientos) se prueban contra un
// Postgres de verdad en test/app.e2e-spec.ts. Acá, el armado de la papelera.
describe('NodesService.findTrash', () => {
  const row = (id: string, parentId: string | null, group: string) => ({
    node: { id, parentId, title: id },
    group,
  });

  async function trashOf(rows: ReturnType<typeof row>[]) {
    const query = {
      from: () => query,
      where: () => query,
      orderBy: () => rows,
    };
    const module = await Test.createTestingModule({
      providers: [
        NodesService,
        { provide: DB_PROVIDER, useValue: { select: () => query } },
      ],
    }).compile();
    return module.get(NodesService).findTrash('u1');
  }

  it('agrupa lo borrado junto y cuenta todos los niveles', async () => {
    const list = await trashOf([
      row('carpeta', 'padre-activo', 't2'),
      row('sub', 'carpeta', 't2'),
      row('nota', 'sub', 't2'),
    ]);
    expect(list).toEqual([
      expect.objectContaining({ id: 'carpeta', itemCount: 2 }),
    ]);
  });

  it('lista aparte lo que se borró en otro momento, por poco que sea', async () => {
    const list = await trashOf([
      row('carpeta', null, '2026-01-01 00:00:00.000002'),
      row('nota', 'carpeta', '2026-01-01 00:00:00.000001'),
    ]);
    expect(list.map((n) => [n.id, n.itemCount])).toEqual([
      ['carpeta', 0],
      ['nota', 0],
    ]);
  });
});
