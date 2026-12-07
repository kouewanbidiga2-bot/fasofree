import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsISO8601,
  IsInt,
  IsNumber,
  IsObject,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class TourPoint {
  @IsNumber() @Min(-85) @Max(85) lat: number;
  @IsNumber() @Min(-180) @Max(180) lng: number;
}

class Pickup extends TourPoint {
  @IsString() @Matches(/\S/) @MaxLength(180) address: string;
}

class Stop extends Pickup {
  @IsUUID('4') id: string;
  @IsString() @Matches(/\S/) @MaxLength(100) name: string;
  @Matches(/^\+226[0-9]{8}$/) phone: string;
}

class Allocation {
  @IsUUID('4') stopId: string;
  @IsInt() @Min(1) @Max(10000) quantity: number;
}

class Lot {
  @IsString() @Matches(/\S/) @MaxLength(100) name: string;
  @IsInt() @Min(1) @Max(10000) quantity: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(30000) weightKg: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => Allocation)
  allocations: Allocation[];
}

export class CreateTour {
  @IsUUID('4') id: string;
  @IsString() @Matches(/\S/) @MaxLength(120) title: string;
  @IsISO8601({ strict: true })
  @Matches(/Z$|[+-]\d{2}:\d{2}$/)
  departureAt: string;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => Pickup) pickup: Pickup;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => Stop)
  stops: Stop[];
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => Lot)
  lots: Lot[];
  @IsBoolean() notifyRecipients: boolean;
}

export class AssignTour {
  @IsUUID('4') providerId: string;
}

export class RecipientAccess {
  @IsUUID('4') token: string;
}

export class RecipientPoint extends TourPoint {
  @IsUUID('4') token: string;
}
