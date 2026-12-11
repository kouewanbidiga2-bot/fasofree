/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth } from '@nestjs/swagger';
import { AssistantService } from './assistant.service';
import { AskAssistantDto } from './dto/ask-assistant.dto';
import { VoiceActionDto } from './dto/voice-action.dto';

/** Guide des parcours de livraison Koliwa. */
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistantService: AssistantService) {}

  // Lecture seule et statique : reste publique.
  @Get()
  meta() {
    return this.assistantService.meta();
  }

  // 🔒 Les routes qui appellent le modèle payant exigent un compte connecté
  // et une limite serrée : un anonyme ne doit pas consommer le quota.
  @ApiBearerAuth()
  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('ask')
  async ask(@Body() dto: AskAssistantDto) {
    return this.assistantService.ask(dto.question);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('voice-action')
  async voiceAction(@Body() dto: VoiceActionDto) {
    return this.assistantService.voiceAction(dto.question);
  }
}
