import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { IsTitle } from './is-title.decorator';

export class CreateNodeDto {
  @IsIn(['folder', 'note'])
  type: 'folder' | 'note' = 'note';

  @IsTitle()
  title: string;

  @IsOptional()
  @IsUUID()
  parentId?: string;
}
