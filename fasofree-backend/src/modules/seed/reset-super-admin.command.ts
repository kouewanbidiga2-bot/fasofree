/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Command } from 'nestjs-command';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';

import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/entities/user-role.enum';
import { assertSeedAllowed, BCRYPT_ROUNDS } from './seed-password';

@Injectable()
export class ResetSuperAdminCommand {
  private readonly logger = new Logger(ResetSuperAdminCommand.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  @Command({
    command: 'seed:super-admin',
    describe: 'Crée ou réinitialise de force le compte Super Admin maître',
  })
  async run(): Promise<void> {
    assertSeedAllowed('seed:super-admin');
    const masterEmail = 'bidigaimrane7@gmail.com';
    const masterPassword = process.env.SEED_MASTER_ADMIN_PASSWORD;
    if (!masterPassword || masterPassword.length < 12 || Buffer.byteLength(masterPassword, 'utf8') > 72) {
      throw new Error('Configurer SEED_MASTER_ADMIN_PASSWORD avec au moins 12 caractères et au plus 72 octets.');
    }

    const passwordHash = await bcrypt.hash(masterPassword, BCRYPT_ROUNDS);
    let user = await this.userRepository.findOne({
      where: { email: masterEmail },
    });

    if (!user) {
      user = this.userRepository.create({
        // Id stable du compte maître (le trigger BDD exige id + email conformes
        // pour toute création de super admin).
        id: 'e22f06f8-451d-4c78-b6bb-b31ce3d85f6b',
        email: masterEmail,
        fullName: 'BIDIGA Imrane',
        phone: '22677836217',
        passwordHash,
        // ✅ FIX #38 : plus de mot de passe en clair en base
        role: UserRole.SUPER_ADMIN,
        isActive: true,
        applicationStatus: null,
        applicationType: null,
        applicationData: null,
      });
    } else {
      user.passwordHash = passwordHash;
      // ✅ FIX #38 : passwordPlain supprimé
      user.role = UserRole.SUPER_ADMIN;
      user.isActive = true;
      user.applicationStatus = null;
      user.applicationType = null;
      user.applicationData = null;
    }

    const saved = await this.userRepository.save(user);

    this.logger.log(
      `Super Admin réinitialisé: ${saved.email}, rôle=${saved.role}, actif=${saved.isActive}, bcrypt=${BCRYPT_ROUNDS} rounds`,
    );
  }
}
