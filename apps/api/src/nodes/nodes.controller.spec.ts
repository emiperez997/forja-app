import { Test } from '@nestjs/testing';
import { NodesController } from './nodes.controller';
import { NodesService } from './nodes.service';

describe('NodesController', () => {
  const nodesService = {
    search: jest.fn().mockResolvedValue([{ id: 'n1' }]),
    update: jest.fn().mockResolvedValue({ id: 'n1' }),
  };
  const user = { userId: 'u1' };
  let controller: NodesController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      controllers: [NodesController],
      providers: [{ provide: NodesService, useValue: nodesService }],
    }).compile();
    controller = module.get(NodesController);
  });

  it('no consulta la base si la búsqueda está vacía', () => {
    expect(controller.search(user, '  ')).toEqual([]);
    expect(nodesService.search).not.toHaveBeenCalled();
  });

  it('siempre opera con el usuario de la sesión', async () => {
    await controller.search(user, 'hola');
    expect(nodesService.search).toHaveBeenCalledWith('u1', 'hola');
    await controller.update(user, 'n1', { title: 'nuevo' });
    expect(nodesService.update).toHaveBeenCalledWith('u1', 'n1', {
      title: 'nuevo',
    });
  });
});
