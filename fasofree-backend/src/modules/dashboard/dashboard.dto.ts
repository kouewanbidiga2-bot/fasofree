import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { TEAMS } from './dashboard-policy';
import type { Team } from './dashboard-policy';

export class InviteDto {
  @IsEmail() @MaxLength(150) email: string;
  @IsIn([...TEAMS]) team: Team;
  @IsOptional() @IsIn(['email', 'link']) delivery?: 'email' | 'link';
}

export class ActivateDto {
  @Matches(/^[a-f0-9]{64}$/) token: string;
  @IsString() @MinLength(2) @MaxLength(100) fullName: string;
  @IsString() @MinLength(12) @MaxLength(72) password: string;
}

export class StaffUpdateDto {
  @IsIn([...TEAMS]) team: Team;
  @IsBoolean() active: boolean;
}

export class ChatDto {
  @IsString() @MaxLength(100) scope: string;
  @IsString() @MinLength(1) @MaxLength(2000) body: string;
}

export class AssignDto {
  @IsUUID() driverId: string;
  @IsOptional() @IsUUID() replaceDriverId?: string;
}

export class BroadcastDto {
  @IsOptional() @IsUUID() requestId?: string;
  @IsIn(['client', 'pro']) app: 'client' | 'pro';
  @IsIn(['all', 'group', 'person']) audience: 'all' | 'group' | 'person';
  @IsOptional() @IsString() @MaxLength(36) target?: string;
  @IsString() @MinLength(3) @MaxLength(160) title: string;
  @IsString() @MinLength(3) @MaxLength(1000) body: string;
  @IsOptional() @IsString() @MaxLength(100) path?: string;
  @IsOptional() @IsDateString() scheduledAt?: string;
}
