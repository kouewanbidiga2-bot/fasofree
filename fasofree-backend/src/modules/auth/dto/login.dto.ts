/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { accountSpaces, type AccountSpace } from './account-space';

export class LoginDto {
  @ApiProperty({ example: 'client@fasofree.bf', description: 'Email ou numéro de téléphone' })
  @IsString()
  email: string;

  @ApiProperty({ example: 'MotDePasseFort123!', format: 'password' })
  @IsString()
  @MinLength(8)
  password: string;

  @IsOptional()
  @IsIn(accountSpaces)
  space?: AccountSpace;
}
