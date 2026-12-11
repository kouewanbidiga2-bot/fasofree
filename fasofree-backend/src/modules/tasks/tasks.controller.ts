import {
  Body,
  Controller,
  Get,
  Header,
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
import type { Principal } from '../dashboard/dashboard-policy';
import { CreateTaskDto, UpdateTaskDto } from './task.dto';
import { TasksService } from './tasks.service';

type AuthenticatedRequest = { user: Principal };

@Controller('dashboard/tasks')
@UseGuards(AuthGuard('jwt'))
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @Req() { user }: AuthenticatedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.tasks.list(user, from, to);
  }

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  create(@Req() { user }: AuthenticatedRequest, @Body() body: CreateTaskDto) {
    return this.tasks.create(user, body);
  }

  @Patch(':id')
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  update(
    @Req() { user }: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateTaskDto,
  ) {
    return this.tasks.update(user, id, body);
  }
}
