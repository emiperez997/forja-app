export interface NodeItem {
  id: string;
  userId: string;
  parentId: string | null;
  type: 'folder' | 'note';
  title: string;
  content: unknown | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TreeNode extends NodeItem {
  children: TreeNode[];
}

/** Algo que se borró, con la cantidad de elementos que se fueron adentro. */
export interface TrashItem extends Omit<NodeItem, 'content'> {
  itemCount: number;
}
