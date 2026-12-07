/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { resolveJwtSecret } from '../../../config/jwt.config';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/entities/user-role.enum';
import { Brand } from '../../brands/entities/brand.entity';
import { Business } from '../../businesses/entities/business.entity';

export interface JwtPayload {
  sub: string;
  role: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Brand)
    private readonly brandRepository: Repository<Brand>,
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
  ) {
    const secret = resolveJwtSecret(configService);
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: JwtPayload) {
    if (!payload.sub) {
      throw new UnauthorizedException("Jeton d'accès invalide");
    }

    const user = await this.userRepository.findOne({
      where: { id: payload.sub },
    });
    if (!user) {
      throw new UnauthorizedException('Compte introuvable');
    }
    if (!user.isActive) {
      throw new UnauthorizedException('Ce compte est désactivé');
    }
    if (payload.role !== user.role) {
      throw new UnauthorizedException('Le rôle de ce compte a changé. Reconnectez-vous.');
    }

    const result: Record<string, any> = { userId: user.id, role: user.role };

    // 🏷️ Pour les marchands : inclure brandId et branches dans le token validé
    if (user.role === UserRole.BUSINESS_ADMIN) {
      const brands = await this.brandRepository.find({
        where: { ownerId: user.id },
        relations: { businesses: true },
      });

      if (brands.length > 0) {
        const brand = brands[0];
        result.brandId = brand.id;
        result.branches = brand.businesses.map((b) => ({
          id: b.id,
          name: b.name,
          isOpen: b.isOpen,
        }));
        result.businessId = brand.businesses[0]?.id || null;
      } else {
        const business = await this.businessRepository.findOne({
          where: { ownerId: user.id },
        });
        if (business) {
          result.businessId = business.id;
        }
      }
    }

    return result;
  }
}
