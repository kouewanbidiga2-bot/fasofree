import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UserRole } from '../users/entities/user-role.enum';
import { User } from '../users/entities/user.entity';

describe('AuthService — connexions par espace', () => {
  it('sélectionne le bon compte lorsque les deux espaces partagent une adresse', async () => {
    const email = 'meme-adresse@example.test';
    const accounts = [
      { id: 'client', email, role: UserRole.CLIENT, password: 'client-test-password' },
      { id: 'courier', email, role: UserRole.DRIVER, password: 'courier-test-password' },
    ];
    const users = await Promise.all(accounts.map(async ({ password, ...account }) => ({
      ...account,
      passwordHash: await bcrypt.hash(password, 4),
      isActive: true,
      isEmailVerified: true,
    }) as User));
    let roles: UserRole[] = [];
    const query = {
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockImplementation((_sql, params: { roles: UserRole[] }) => {
        roles = params.roles;
        return query;
      }),
      getOne: jest.fn().mockImplementation(() => users.find(user => roles.includes(user.role))),
    };
    const tokens = { sign: jest.fn(({ sub }) => sub) };
    const service = new AuthService(
      { createQueryBuilder: () => query, update: jest.fn() } as never,
      {} as never, {} as never, tokens as never, {} as never,
      { isVipActive: async () => false } as never,
      {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    );

    await expect(service.login({ email, password: accounts[0].password, space: 'client' }))
      .resolves.toMatchObject({ access_token: 'client' });
    await expect(service.login({ email, password: accounts[1].password, space: 'courier' }))
      .resolves.toMatchObject({ access_token: 'courier' });
    await expect(service.login({ email, password: accounts[1].password, space: 'client' }))
      .rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.login({ email, password: accounts[0].password, space: 'team' }))
      .rejects.toBeInstanceOf(UnauthorizedException);
    expect(tokens.sign).toHaveBeenCalledTimes(2);
  });
});
