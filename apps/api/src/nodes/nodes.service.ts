import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DB_PROVIDER, type DrizzleDB } from '../db/db.module';
import { nodes, users } from '../db/schema';
import { CreateNodeDto } from './dto/create-node.dto';
import { UpdateNodeDto } from './dto/update-node.dto';

import {
  isNull,
  isNotNull,
  and,
  desc,
  eq,
  ilike,
  inArray,
  notInArray,
  sql,
} from 'drizzle-orm';

type Tx = Parameters<Parameters<DrizzleDB['transaction']>[0]>[0];

/** Todo menos `content`, que puede pesar varios MB. */
const summaryColumns = {
  id: nodes.id,
  userId: nodes.userId,
  parentId: nodes.parentId,
  type: nodes.type,
  title: nodes.title,
  position: nodes.position,
  createdAt: nodes.createdAt,
  updatedAt: nodes.updatedAt,
  deletedAt: nodes.deletedAt,
};

@Injectable()
export class NodesService {
  constructor(@Inject(DB_PROVIDER) private db: DrizzleDB) {}

  async findAll(userId: string) {
    return this.db
      .select()
      .from(nodes)
      .where(and(eq(nodes.userId, userId), isNull(nodes.deletedAt)));
  }

  /**
   * Una entrada por cada cosa que se borró: lo que se fue junto con una carpeta
   * no se lista aparte, se cuenta en `itemCount`.
   */
  async findTrash(userId: string) {
    const rows = await this.db
      // como texto para no perder los microsegundos, que distinguen los grupos
      .select({
        node: summaryColumns,
        group: sql<string>`${nodes.deletedAt}::text`,
      })
      .from(nodes)
      .where(and(eq(nodes.userId, userId), isNotNull(nodes.deletedAt)))
      .orderBy(desc(nodes.deletedAt), nodes.title);

    const groupById = new Map(rows.map(({ node, group }) => [node.id, group]));
    const children = new Map<string, string[]>();
    const roots: (typeof rows)[number]['node'][] = [];
    for (const { node, group } of rows) {
      if (node.parentId && groupById.get(node.parentId) === group) {
        const siblings = children.get(node.parentId) ?? [];
        children.set(node.parentId, [...siblings, node.id]);
      } else {
        roots.push(node);
      }
    }

    const countInside = (id: string): number =>
      (children.get(id) ?? []).reduce(
        (total, child) => total + 1 + countInside(child),
        0,
      );

    return roots.map((node) => ({ ...node, itemCount: countInside(node.id) }));
  }

  async findOne(userId: string, id: string) {
    const [node] = await this.db
      .select()
      .from(nodes)
      .where(and(eq(nodes.id, id), eq(nodes.userId, userId)));

    if (!node) throw new NotFoundException('Nodo no encontrado');
    return node;
  }

  async search(userId: string, query: string) {
    return this.db
      .select()
      .from(nodes)
      .where(
        and(
          eq(nodes.userId, userId),
          isNull(nodes.deletedAt),
          ilike(nodes.title, `%${query}%`),
        ),
      );
  }

  async create(userId: string, dto: CreateNodeDto) {
    return this.db.transaction(async (tx) => {
      if (dto.parentId) {
        await this.lockTree(tx, userId);
        await this.assertValidParent(tx, userId, dto.parentId);
      }

      const [node] = await tx
        .insert(nodes)
        .values({
          userId,
          type: dto.type,
          title: dto.title,
          parentId: dto.parentId ?? null,
          content: null,
        })
        .returning();
      return node;
    });
  }

  /**
   * Título y contenido se pueden guardar aunque el nodo esté en la papelera: un
   * autoguardado que llega después del borrado no se tiene que perder.
   */
  async update(userId: string, id: string, dto: UpdateNodeDto) {
    return this.db.transaction(async (tx) => {
      const isMove = dto.parentId !== undefined;
      if (isMove) await this.lockTree(tx, userId);

      const node = await this.findOwned(tx, userId, id);
      if (isMove && node.deletedAt) {
        throw new BadRequestException(
          'No se puede mover algo que está en la papelera',
        );
      }
      if (dto.parentId) {
        await this.assertValidParent(tx, userId, dto.parentId, id);
      }

      const [updated] = await tx
        .update(nodes)
        .set({ ...dto, updatedAt: new Date() })
        .where(and(eq(nodes.id, id), eq(nodes.userId, userId)))
        .returning();

      // se pudo haber eliminado para siempre entre la consulta y el update
      if (!updated) throw new NotFoundException('Nodo no encontrado');
      return updated;
    });
  }

  /** Manda a la papelera el nodo y todo lo activo que tenga adentro. */
  async remove(userId: string, id: string) {
    return this.db.transaction(async (tx) => {
      await this.lockTree(tx, userId);
      const node = await this.findOwned(tx, userId, id);

      if (!node.deletedAt) {
        // Todo el grupo comparte `deletedAt`, y ningún otro grupo del usuario
        // lo repite: así se sabe después qué se borró junto. Va como subconsulta
        // para que Postgres la evalúe una sola vez.
        const deletedAt = sql`(select greatest(
          clock_timestamp() at time zone 'utc',
          (select max(deleted_at) + interval '1 microsecond'
            from nodes where user_id = ${userId})
        ))`;
        await tx
          .update(nodes)
          .set({ deletedAt })
          .where(inArray(nodes.id, this.groupOf(userId, id)));
      }
      return this.findOwned(tx, userId, id);
    });
  }

  /** Restaura el nodo y lo que se borró junto con él. */
  async restore(userId: string, id: string) {
    return this.db.transaction(async (tx) => {
      await this.lockTree(tx, userId);
      const node = await this.findOwned(tx, userId, id);

      if (node.deletedAt) {
        // el padre se mira antes: si no es una carpeta activa y propia, lo
        // restaurado no se vería, así que va a la raíz
        const [parent] = node.parentId
          ? await tx
              .select({ id: nodes.id })
              .from(nodes)
              .where(
                and(
                  eq(nodes.id, node.parentId),
                  eq(nodes.userId, userId),
                  isNull(nodes.deletedAt),
                ),
              )
          : [];

        await tx
          .update(nodes)
          .set({ deletedAt: null })
          .where(inArray(nodes.id, this.groupOf(userId, id)));

        if (node.parentId && !parent) {
          await tx
            .update(nodes)
            .set({ parentId: null })
            .where(eq(nodes.id, id));
        }
      }
      return this.findOwned(tx, userId, id);
    });
  }

  /**
   * Borra de verdad el nodo y lo que se borró junto con él. Lo demás que cuelgue
   * de ahí (notas activas de datos viejos, o cosas borradas por separado) pasa a
   * la raíz antes, porque la FK con ON DELETE CASCADE se lo llevaría puesto.
   */
  async removePermanent(userId: string, id: string) {
    return this.db.transaction(async (tx) => {
      await this.lockTree(tx, userId);
      const node = await this.findOwned(tx, userId, id);
      if (!node.deletedAt) {
        throw new BadRequestException(
          'Solo se puede eliminar para siempre algo que está en la papelera',
        );
      }

      const group = this.groupOf(userId, id);
      await tx
        .update(nodes)
        .set({ parentId: null })
        .where(
          and(inArray(nodes.parentId, group), notInArray(nodes.id, group)),
        );
      await tx.delete(nodes).where(inArray(nodes.id, group));
      return { deleted: true };
    });
  }

  /**
   * Serializa los cambios de estructura de un usuario hasta el fin de la
   * transacción: dos movimientos cruzados podrían pasar la validación a la vez
   * y formar un ciclo.
   */
  private async lockTree(tx: Tx, userId: string) {
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for('no key update');
  }

  private async findOwned(tx: Tx, userId: string, id: string) {
    const [node] = await tx
      .select(summaryColumns)
      .from(nodes)
      .where(and(eq(nodes.id, id), eq(nodes.userId, userId)));

    if (!node) throw new NotFoundException('Nodo no encontrado');
    return node;
  }

  /**
   * Subconsulta con los ids del nodo y de los descendientes que están en su mismo
   * estado: si está activo, los activos; si está en la papelera, los que se
   * borraron junto con él. (UNION, sin ALL, para cortar si hubiera un ciclo.)
   */
  private groupOf(userId: string, id: string) {
    return sql`(
      with recursive tree as (
        select id, deleted_at from nodes
          where id = ${id} and user_id = ${userId}
        union
        select child.id, child.deleted_at from nodes child
          join tree on child.parent_id = tree.id
          where child.user_id = ${userId}
            and child.deleted_at is not distinct from tree.deleted_at
      )
      select id from tree
    )`;
  }

  /** El destino tiene que ser una carpeta activa y propia, fuera de `movedId`. */
  private async assertValidParent(
    tx: Tx,
    userId: string,
    parentId: string,
    movedId?: string,
  ) {
    const [parent] = await tx
      .select({ type: nodes.type })
      .from(nodes)
      .where(
        and(
          eq(nodes.id, parentId),
          eq(nodes.userId, userId),
          isNull(nodes.deletedAt),
        ),
      );
    if (!parent) throw new BadRequestException('La carpeta destino no existe');
    if (parent.type !== 'folder') {
      throw new BadRequestException('El destino tiene que ser una carpeta');
    }
    if (!movedId) return;

    const { rows } = await tx.execute(sql`
      with recursive ancestors as (
        select id, parent_id from nodes where id = ${parentId}
        union
        select n.id, n.parent_id from nodes n
          join ancestors a on n.id = a.parent_id
      )
      select id from ancestors where id = ${movedId}
    `);
    if (rows.length > 0) {
      throw new BadRequestException(
        'No se puede mover una carpeta adentro de sí misma',
      );
    }
  }
}
