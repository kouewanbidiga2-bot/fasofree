/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

/** Document légal + version acceptés (protocole README §5). */
export class AcceptedDocDto {
  @ApiProperty({ example: 'FR-CGU-001', description: 'Code du document (FR-CGU-001, FR-PRIV-002…)' })
  @IsString()
  @Matches(/^[A-Z]{2}-[A-Z0-9-]{2,17}$/, {
    message: 'docCode invalide (format attendu : FR-XXXX-XXX)',
  })
  docCode: string;

  @ApiProperty({ example: '1.0', description: 'Version actuelle du document' })
  @IsString()
  docVersion: string;
}

/** Corps de POST /legal/acceptances (enregistrement d'une acceptation). */
export class RecordAcceptanceDto {
  @ApiProperty({ example: 'FR-CGU-001' })
  @IsString()
  @Matches(/^[A-Z]{2}-[A-Z0-9-]{2,17}$/, {
    message: 'docCode invalide (format attendu : FR-XXXX-XXX)',
  })
  docCode: string;

  @ApiProperty({ example: '1.0' })
  @IsString()
  docVersion: string;

  @ApiPropertyOptional({ enum: ['case-a-cocher'], example: 'case-a-cocher' })
  @IsOptional()
  @IsIn(['case-a-cocher'])
  mechanism?: string;

  @ApiPropertyOptional({ example: 'web', description: 'Contexte : web, mobile, dashboard…' })
  @IsOptional()
  @IsString()
  source?: string;
}

/** Corps de POST /legal/contracts/sign (code OTP de signature). */
export class SignContractDto {
  @ApiProperty({ example: '12345678', description: 'Code OTP à 8 chiffres reçu par email/SMS' })
  @IsString()
  @Matches(/^\d{8}$/, { message: 'Code OTP attendu : 8 chiffres' })
  code: string;
}