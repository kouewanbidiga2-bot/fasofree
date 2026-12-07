import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import {
  ActivateDto,
  AssignDto,
  BroadcastDto,
  ChatDto,
  InviteDto,
  StaffUpdateDto,
} from './dashboard.dto';
import type { Principal } from './dashboard-policy';
import { DashboardService } from './dashboard.service';

type AuthenticatedRequest = { user: Principal };

@Controller('dashboard/invitations')
export class DashboardInvitationController {
  constructor(private readonly dashboard: DashboardService) {}

  @Post('activate')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  activate(@Body() body: ActivateDto) {
    return this.dashboard.activate(body);
  }
}

@Controller('dashboard')
@UseGuards(AuthGuard('jwt'))
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('me')
  profile(@Req() { user }: AuthenticatedRequest) {
    return this.dashboard.profile(user);
  }

  @Get('overview')
  overview(@Req() { user }: AuthenticatedRequest) {
    return this.dashboard.overview(user);
  }

  @Get('finance')
  finance(@Req() { user }: AuthenticatedRequest) {
    return this.dashboard.finance(user);
  }

  @Get('deliveries')
  deliveries(
    @Req() { user }: AuthenticatedRequest,
    @Query('view') view?: string,
    @Query('q') search?: string,
  ) {
    return this.dashboard.deliveries(user, view, search);
  }

  @Get('deliveries/:id')
  delivery(
    @Req() { user }: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.dashboard.delivery(user, id);
  }

  @Post('deliveries/:id/claim')
  claim(
    @Req() { user }: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.dashboard.workCase(user, id);
  }

  @Post('deliveries/:id/resolve')
  resolve(
    @Req() { user }: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.dashboard.workCase(user, id, true);
  }

  @Post('deliveries/:id/escalate')
  escalate(
    @Req() { user }: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.dashboard.escalate(user, id);
  }

  @Post('deliveries/:id/assign')
  assign(
    @Req() { user }: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AssignDto,
  ) {
    return this.dashboard.assign(user, id, body.driverId, body.replaceDriverId);
  }

  @Get('drivers')
  drivers(
    @Req() { user }: AuthenticatedRequest,
    @Query('orderId', new ParseUUIDPipe({ optional: true })) orderId?: string,
  ) {
    return this.dashboard.drivers(user, orderId);
  }

  @Get('team')
  team(@Req() { user }: AuthenticatedRequest) {
    return this.dashboard.members(user);
  }

  @Post('team/invite')
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  invite(@Req() { user }: AuthenticatedRequest, @Body() body: InviteDto) {
    return this.dashboard.invite(user, body);
  }

  @Patch('team/:id')
  updateStaff(
    @Req() { user }: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StaffUpdateDto,
  ) {
    return this.dashboard.updateStaff(user, id, body);
  }

  @Get('inbox')
  inbox(@Req() { user }: AuthenticatedRequest) {
    return this.dashboard.inbox(user);
  }

  @Get('messages')
  messages(
    @Req() { user }: AuthenticatedRequest,
    @Query('scope') scope?: string,
  ) {
    return this.dashboard.messages(
      user,
      typeof scope === 'string' ? scope : '',
    );
  }

  @Post('messages')
  @Throttle({ default: { limit: 25, ttl: 60000 } })
  sendMessage(@Req() { user }: AuthenticatedRequest, @Body() body: ChatDto) {
    return this.dashboard.sendMessage(user, body);
  }

  @Get('broadcasts')
  broadcasts(@Req() { user }: AuthenticatedRequest) {
    return this.dashboard.broadcasts(user);
  }

  @Get('broadcasts/recipients')
  recipients(
    @Req() { user }: AuthenticatedRequest,
    @Query('app') app: BroadcastDto['app'],
    @Query('q') term?: string,
  ) {
    return this.dashboard.recipients(
      user,
      app,
      typeof term === 'string' ? term : '',
    );
  }

  @Post('broadcasts/preview')
  preview(@Req() { user }: AuthenticatedRequest, @Body() body: BroadcastDto) {
    return this.dashboard.previewBroadcast(user, body);
  }

  @Post('broadcasts')
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  broadcast(@Req() { user }: AuthenticatedRequest, @Body() body: BroadcastDto) {
    return this.dashboard.createBroadcast(user, body);
  }
}
