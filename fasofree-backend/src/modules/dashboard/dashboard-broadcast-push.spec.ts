import { DashboardService } from './dashboard.service';

describe('Notifications mobiles des diffusions Koliwa', () => {
  it('pousse uniquement les destinataires effectivement enregistrés après validation de la transaction', async () => {
    const pushToUsers = jest.fn();
    const tx = {
      query: jest.fn()
        .mockResolvedValueOnce([{ authorId: 'direction', app: 'client', audience: 'all', title: 'Information', body: 'Message de test', path: '/profile' }])
        .mockResolvedValueOnce([{ role: 'super_admin' }])
        .mockResolvedValueOnce([{ userId: 'client-test' }])
        .mockResolvedValueOnce([]),
    };
    const db = {
      query: jest.fn().mockResolvedValue([{ id: 'diffusion-test' }]),
      transaction: jest.fn(async (work) => {
        const result = await work(tx);
        expect(pushToUsers).not.toHaveBeenCalled();
        return result;
      }),
    };
    const service = new DashboardService(db as never, {} as never, {} as never, {} as never, {} as never, { pushToUsers } as never);

    await service.publishDue();

    expect(pushToUsers).toHaveBeenCalledTimes(1);
    expect(pushToUsers).toHaveBeenCalledWith(
      ['client-test'], 'Information', 'Message de test',
      { type: 'IN_APP_NOTIFICATION', actionUrl: '/profile' },
    );
  });
});
