import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

const ZONED = /Z$|[+-]\d{2}:\d{2}$/;

export class CreateTaskDto {
  @IsString() @Matches(/\S/) @MaxLength(160) title: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsISO8601({ strict: true }) @Matches(ZONED) dueAt: string;
  @IsOptional() @IsIn(['low', 'normal', 'high']) priority?: 'low' | 'normal' | 'high';
  @IsOptional() @IsUUID('4') assigneeId?: string;
}

export class UpdateTaskDto {
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(160) title?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(ZONED) dueAt?: string;
  @IsOptional() @IsIn(['low', 'normal', 'high']) priority?: 'low' | 'normal' | 'high';
  @IsOptional() @IsUUID('4') assigneeId?: string;
  @IsOptional() @IsIn(['todo', 'done']) status?: 'todo' | 'done';
}
