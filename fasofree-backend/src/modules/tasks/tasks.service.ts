import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Between,
  In,
  IsNull,
  LessThanOrEqual,
  Repository,
} from 'typeorm';
import { DashboardService } from '../dashboard/dashboard.service';
import type { Principal } from '../dashboard/dashboard-policy';
import { NotificationType } from '../notifications/entities/notification.entity';
import { NotificationStoreService } from '../notifications/notification-store.service';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/entities/user-role.enum';
import { CreateTaskDto, UpdateTaskDto } from './task.dto';
import { TeamTask } from './task.entity';

const DAY = 24 * 60 * 60 * 1000;
const REMINDER_WINDOW_MS = 30 * 60 * 1000;
const stamp = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Africa/Ouagadougou',
});

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    @InjectRepository(TeamTask) private readonly tasks: Repository<TeamTask>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly dashboard: DashboardService,
    private readonly store: NotificationStoreService,
  ) {}

  /** Liste les tâches d'une période (mois affiché dans le calendrier). */
  async list(actor: Principal, from?: string, to?: string) {
    await this.dashboard.profile(actor);
    const start = from ? this.date(from, 'Début') : new Date(Date.now() - 31 * DAY);
    const end = to ? this.date(to, 'Fin') : new Date(Date.now() + 400 * DAY);
    if (end.getTime() <= start.getTime())
      throw new BadRequestException('La période choisie est invalide.');
    const rows = await this.tasks.find({
      where: { dueAt: Between(start, end) },
      order: { dueAt: 'ASC' },
      take: 500,
    });
    return this.viewMany(rows);
  }

  async create(actor: Principal, dto: CreateTaskDto) {
    await this.dashboard.profile(actor);
    const assigneeId = dto.assigneeId
      ? await this.memberId(dto.assigneeId)
      : null;
    const saved = await this.tasks.save(
      this.tasks.create({
        createdBy: actor.userId,
        assigneeId,
        title: dto.title.trim(),
        notes: dto.notes?.trim() || null,
        dueAt: this.date(dto.dueAt, 'Échéance'),
        status: 'todo',
        priority: dto.priority ?? 'normal',
        reminderSentAt: null,
        doneAt: null,
      }),
    );
    const [row] = await this.viewMany([saved]);
    return row;
  }

  async update(actor: Principal, id: string, dto: UpdateTaskDto) {
    await this.dashboard.profile(actor);
    const task = await this.tasks.findOneBy({ id });
    if (!task) throw new NotFoundException('Tâche introuvable.');
    if (dto.assigneeId) task.assigneeId = await this.memberId(dto.assigneeId);
    if (dto.title !== undefined) task.title = dto.title.trim();
    if (dto.notes !== undefined) task.notes = dto.notes.trim() || null;
    if (dto.priority) task.priority = dto.priority;
    if (dto.dueAt) {
      task.dueAt = this.date(dto.dueAt, 'Échéance');
      // Une nouvelle échéance doit pouvoir déclencher un nouveau rappel.
      task.reminderSentAt = null;
    }
    if (dto.status) {
      task.status = dto.status;
      task.doneAt = dto.status === 'done' ? new Date() : null;
    }
    const saved = await this.tasks.save(task);
    const [row] = await this.viewMany([saved]);
    return row;
  }

  /**
   * Rappel : tâches qui arrivent à échéance dans les 30 minutes.
   * La notification est déposée en base puis poussée en FCM à la personne
   * concernée (assigné, sinon créateur). Aucun e-mail n'est envoyé.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sendDueReminders(): Promise<void> {
    const now = new Date();
    const due = await this.tasks.find({
      where: {
        status: 'todo',
        reminderSentAt: IsNull(),
        dueAt: Between(now, new Date(now.getTime() + REMINDER_WINDOW_MS)),
      },
      order: { dueAt: 'ASC' },
      take: 100,
    });
    for (const task of due) {
      const claimed = await this.tasks.update(
        { id: task.id, reminderSentAt: IsNull() },
        { reminderSentAt: now },
      );
      if (!claimed.affected) continue;
      try {
        await this.store.create({
          userId: task.assigneeId ?? task.createdBy,
          type: NotificationType.SYSTEM,
          title: 'Rappel de tâche',
          body: `${task.title} — échéance ${stamp.format(task.dueAt)}`,
          actionUrl: '/taches',
        });
      } catch (error) {
        this.logger.warn(
          `[Tâches] Rappel ${task.id} non envoyé : ${(error as Error).message}`,
        );
      }
    }
  }

  /** Tâche en retard, jamais rappelée et échéance dépassée : marquer comme vue. */
  @Cron(CronExpression.EVERY_HOUR)
  async markMissedReminders(): Promise<void> {
    await this.tasks.update(
      {
        status: 'todo',
        reminderSentAt: IsNull(),
        dueAt: LessThanOrEqual(new Date(Date.now() - REMINDER_WINDOW_MS)),
      },
      { reminderSentAt: new Date() },
    );
  }

  private date(value: string, label: string): Date {
    const date = new Date(value);
    if (!Number.isFinite(+date))
      throw new BadRequestException(`${label} invalide.`);
    return date;
  }

  /** Vérifie que la personne assignée fait bien partie de l'équipe du dashboard. */
  private async memberId(id: string): Promise<string> {
    const [member] = await this.users.find({
      where: {
        id,
        isActive: true,
        role: In([
          UserRole.SUPER_ADMIN,
          UserRole.ADMIN,
          UserRole.SUPPORT,
          UserRole.STAFF,
        ]),
      },
      select: { id: true },
    });
    if (!member) throw new BadRequestException('Membre introuvable.');
    return member.id;
  }

  private viewMany(rows: TeamTask[]) {
    const ids = [
      ...new Set(
        rows.flatMap((row) =>
          [row.assigneeId, row.createdBy].filter((id): id is string => !!id),
        ),
      ),
    ];
    return this.users
      .find({
        where: { id: In(ids.length ? ids : ['00000000-0000-0000-0000-000000000000']) },
        select: { id: true, fullName: true },
      })
      .then((people) => {
        const names = new Map(people.map((person) => [person.id, person.fullName]));
        return rows.map((row) => ({
          id: row.id,
          title: row.title,
          notes: row.notes,
          dueAt: row.dueAt,
          status: row.status,
          priority: row.priority,
          assigneeId: row.assigneeId,
          assigneeName: row.assigneeId
            ? (names.get(row.assigneeId) ?? null)
            : null,
          authorName: names.get(row.createdBy) ?? null,
          late:
            row.status === 'todo' && row.dueAt.getTime() < Date.now(),
        }));
      });
  }
}
