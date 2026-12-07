import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import {
  AssignTour,
  CreateTour,
  RecipientAccess,
  RecipientPoint,
} from './tour.dto';
import { TourActor, ToursService } from './tours.service';

@Controller('scheduled-tours')
@UseGuards(AuthGuard('jwt'))
export class ToursController {
  constructor(private readonly tours: ToursService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Request() req: { user: TourActor }) {
    return this.tours.list(req.user);
  }

  @Post()
  @Throttle({ default: { limit: 6, ttl: 60000 } })
  create(@Request() req: { user: TourActor }, @Body() dto: CreateTour) {
    return this.tours.create(req.user, dto);
  }

  @Get('providers')
  @Header('Cache-Control', 'private, no-store')
  providers(@Request() req: { user: TourActor }) {
    return this.tours.getProviders(req.user);
  }

  @Get(':id/route')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  route(
    @Request() req: { user: TourActor },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.tours.route(req.user, id);
  }

  @Post(':id/assign')
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  assign(
    @Request() req: { user: TourActor },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignTour,
  ) {
    return this.tours.assign(req.user, id, dto.providerId);
  }

  @Post(':id/complete')
  complete(
    @Request() req: { user: TourActor },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.tours.complete(req.user, id);
  }
}

@Controller('scheduled-delivery')
export class ScheduledDeliveryController {
  constructor(private readonly tours: ToursService) {}

  @Post('point')
  @Header('Cache-Control', 'private, no-store')
  point(@Body() dto: RecipientAccess) {
    return this.tours.publicStop(dto.token);
  }

  @Patch('point')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 12, ttl: 60000 } })
  update(@Body() { token, ...point }: RecipientPoint) {
    return this.tours.updateStop(token, point);
  }
}
