/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, Matches } from 'class-validator';

export class VerifyOtpDto {
  @ApiProperty({ description: "ID de l'utilisateur" })
  @IsString()
  @IsNotEmpty()
  userId: string;

  @ApiProperty({ description: 'Code OTP à 8 chiffres', example: '12345678' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{8}$/, { message: 'Le code OTP doit contenir exactement 8 chiffres' })
  code: string;
}
