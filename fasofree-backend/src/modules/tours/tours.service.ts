import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  Notification,
  NotificationType,
} from '../notifications/entities/notification.entity';
import { SmsService } from '../notifications/sms.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/entities/user-role.enum';
import { DeliveryAgency } from '../dispatch/entities/delivery-agency.entity';
import { CreateTour, TourPoint } from './tour.dto';
import { Tour, TourRecipient } from './tour.entity';
import { computeTourRoute } from './tour-route';

export type TourActor = { userId: string; role: UserRole };
const managers = [UserRole.ADMIN, UserRole.SUPER_ADMIN];
const providers = [UserRole.AGENCY, UserRole.COURIER, UserRole.DRIVER];
const senders = [UserRole.CLIENT, UserRole.BUSINESS_ADMIN];
const time = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Africa/Ouagadougou',
});

@Injectable()
export class ToursService {
  constructor(
    @InjectRepository(Tour) private readonly tours: Repository<Tour>,
    @InjectRepository(TourRecipient)
    private readonly recipients: Repository<TourRecipient>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly db: DataSource,
    private readonly config: ConfigService,
    private readonly sms: SmsService,
    private readonly dashboard: DashboardService,
  ) {}

  async list(actor: TourActor) {
    const where = (await this.canManage(actor))
      ? {}
      : [{ ownerId: actor.userId }, { providerId: actor.userId }];
    const rows = await this.tours.find({
      where,
      order: { createdAt: 'DESC' },
      take: 50,
    });
    const receipts = rows.length
      ? await this.recipients.find({
          where: { tourId: In(rows.map((row) => row.id)) },
          select: {
            tourId: true,
            stopId: true,
            etaAt: true,
            sms: true,
            positionConfirmedAt: true,
          },
        })
      : [];
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      departureAt: row.departureAt,
      providerId: row.providerId,
      ...row.details,
      notices: receipts.filter((receipt) => receipt.tourId === row.id),
    }));
  }

  async create(actor: TourActor, dto: CreateTour) {
    if (!senders.includes(actor.role))
      throw new ForbiddenException('Utilisez un compte client ou commerçant.');
    const existing = await this.tours.findOneBy({
      id: dto.id,
      ownerId: actor.userId,
    });
    if (existing) return { id: existing.id };
    const { id, departureAt, ...details } = dto;
    const date = new Date(departureAt);
    if (!Number.isFinite(+date) || +date <= Date.now())
      throw new BadRequestException('Choisis un départ dans le futur.');
    const known = new Set(details.stops.map((stop) => stop.id));
    if (known.size !== details.stops.length)
      throw new BadRequestException(
        'Chaque destinataire doit avoir une fiche distincte.',
      );
    const used = new Set<string>();
    for (const lot of details.lots) {
      const assigned = new Set<string>();
      let count = 0;
      for (const { stopId, quantity } of lot.allocations) {
        if (!known.has(stopId) || assigned.has(stopId)) {
          throw new BadRequestException(
            'Chaque destinataire doit apparaître une seule fois par lot.',
          );
        }
        assigned.add(stopId);
        used.add(stopId);
        count += quantity;
      }
      if (count !== lot.quantity)
        throw new BadRequestException('Répartis tous les colis de chaque lot.');
    }
    if (used.size !== known.size)
      throw new BadRequestException(
        'Attribue au moins un colis à chaque destinataire.',
      );

    await this.db.transaction(async (manager) => {
      const created = await manager
        .createQueryBuilder()
        .insert()
        .into(Tour)
        .values({ id, ownerId: actor.userId, departureAt: date, details })
        .orIgnore()
        .returning('id')
        .execute();
      if (!created.raw.length) {
        if (!(await manager.existsBy(Tour, { id, ownerId: actor.userId }))) {
          throw new ConflictException('Référence de demande indisponible.');
        }
        return;
      }
      const supervisors: { id: string }[] = await manager.query(
        `SELECT u.id FROM users u LEFT JOIN dashboard_staff s ON s."userId" = u.id
         WHERE u."isActive" AND (u.role::text = ANY($1)
          OR (u.role::text = 'staff' AND s.team = 'operations' AND u."isEmailVerified"))`,
        [managers],
      );
      if (supervisors.length)
        await manager.insert(
          Notification,
          supervisors.map(({ id: userId }) => ({
            userId,
            type: NotificationType.DELIVERY,
            title: 'Nouvelle tournée à organiser',
            body: 'Une demande de tournée multi-points attend une affectation.',
            actionUrl: '/partenariats',
          })),
        );
    });
    return { id };
  }

  async getProviders(actor: TourActor) {
    await this.requireManager(actor);
    const accounts = await this.users.find({
      where: { role: In(providers), isActive: true },
      select: { id: true, fullName: true, role: true },
      order: { fullName: 'ASC' },
      take: 200,
    });
    const agencyIds = accounts.filter(account => account.role === UserRole.AGENCY).map(account => account.id);
    const agencies = agencyIds.length ? await this.db.manager.find(DeliveryAgency, {
      where: { userId: In(agencyIds), isActive: true, isVerified: true },
      select: { userId: true, name: true },
    }) : [];
    const verified = new Map(agencies.map(agency => [agency.userId, agency.name]));
    return accounts.flatMap(account => {
      if (account.role !== UserRole.AGENCY) return [account];
      const company = verified.get(account.id);
      return company ? [{ ...account, fullName: company }] : [];
    });
  }

  private async canManage(actor: TourActor) {
    if (managers.includes(actor.role)) return true;
    if (actor.role !== UserRole.STAFF) return false;
    try {
      await this.dashboard.profile(actor, ['operations']);
      return true;
    } catch (err) {
      if (err instanceof ForbiddenException) return false;
      throw err;
    }
  }

  private async requireManager(actor: TourActor) {
    if (!(await this.canManage(actor))) throw new ForbiddenException();
  }

  private async findVisible(actor: TourActor, id: string) {
    const tour = await this.tours.findOneBy({ id });
    if (
      !tour ||
      (tour.ownerId !== actor.userId &&
        tour.providerId !== actor.userId &&
        !(await this.canManage(actor)))
    ) {
      throw new NotFoundException('Tournée introuvable.');
    }
    return tour;
  }

  private async calculate(tour: Tour) {
    const key = this.config.get<string>('GOOGLE_ROUTES_API_KEY')?.trim();
    if (!key) return null;
    const result = await computeTourRoute(
      key,
      tour.details.pickup,
      tour.details.stops,
    );
    if (!result) return null;
    let travelSeconds = 0;
    const stops = result.order.map((index, i) => {
      travelSeconds += result.legSeconds[i];
      // Cinq minutes par arrêt précédent pour la remise.
      const etaAt = new Date(
        +tour.departureAt + (travelSeconds + i * 300) * 1000,
      );
      return { stopId: tour.details.stops[index].id, etaAt };
    });
    return {
      ...result,
      stops,
      durationSeconds: result.durationSeconds + stops.length * 300,
    };
  }

  async route(actor: TourActor, id: string) {
    const tour = await this.findVisible(actor, id);
    return this.calculate(tour);
  }

  async assign(actor: TourActor, id: string, providerId: string) {
    await this.requireManager(actor);
    const tour = await this.findVisible(actor, id);
    if (+tour.departureAt <= Date.now())
      throw new ConflictException('Le départ prévu est déjà passé.');
    if (tour.status === 'assigned' && tour.providerId === providerId)
      return { id };
    if (tour.status !== 'requested')
      throw new ConflictException('Cette tournée a déjà été traitée.');
    const provider = await this.users.findOneBy({
      id: providerId,
      role: In(providers),
      isActive: true,
    });
    if (!provider)
      throw new BadRequestException(
        'Le prestataire sélectionné est indisponible.',
      );
    const route = await this.calculate(tour);
    const stops = route
      ? route.order.map((index) => tour.details.stops[index])
      : tour.details.stops;
    const notify = tour.details.notifyRecipients && this.smsEnabled();
    await this.db.transaction(async (manager) => {
      if (provider.role === UserRole.AGENCY) {
        const agency = await manager.findOne(DeliveryAgency, {
          where: { userId: providerId, isActive: true, isVerified: true },
          lock: { mode: 'pessimistic_read' },
        });
        if (!agency) throw new BadRequestException('Cette société doit être active et vérifiée avant affectation.');
      }
      const result = await manager.update(
        Tour,
        { id, status: 'requested' },
        {
          status: 'assigned',
          providerId,
          details: { ...tour.details, stops },
        },
      );
      if (!result.affected)
        throw new ConflictException('Cette tournée a déjà été traitée.');
      await manager.insert(
        TourRecipient,
        tour.details.stops.map((stop) => ({
          tourId: id,
          stopId: stop.id,
          sms: notify ? 'pending' : 'disabled',
          etaAt:
            route?.stops.find((entry) => entry.stopId === stop.id)?.etaAt ??
            null,
        })),
      );
      await manager.insert(Notification, {
        userId: providerId,
        type: NotificationType.DELIVERY,
        title: 'Tournée programmée',
        body: 'Une tournée multi-points vous a été confiée.',
        actionUrl:
          provider.role === UserRole.AGENCY ? '/partenariats' : '/tournees',
      });
      await manager.insert(Notification, {
        userId: tour.ownerId,
        type: NotificationType.DELIVERY,
        title: 'Prestataire désigné',
        body: 'Votre tournée programmée a été confiée à un prestataire.',
        actionUrl: '/partenariats',
      });
    });
    return { id };
  }

  async complete(actor: TourActor, id: string) {
    const tour = await this.findVisible(actor, id);
    if (tour.providerId !== actor.userId && !(await this.canManage(actor)))
      throw new ForbiddenException();
    if (tour.status === 'completed') return { id };
    const result = await this.tours.update(
      { id, status: 'assigned' },
      { status: 'completed' },
    );
    if (!result.affected)
      throw new ConflictException('La tournée doit être affectée.');
    return { id };
  }

  private async activeRecipient(id: string) {
    const recipient = await this.recipients.findOneBy({ id });
    const tour =
      recipient &&
      (await this.tours.findOneBy({
        id: recipient.tourId,
        status: 'assigned',
      }));
    if (!recipient || !tour || +tour.departureAt + 86400000 < Date.now()) {
      throw new NotFoundException('Ce lien de livraison a expiré.');
    }
    return { recipient, tour };
  }

  async publicStop(id: string) {
    const { recipient, tour } = await this.activeRecipient(id);
    const stop = tour.details.stops.find(
      (item) => item.id === recipient.stopId,
    );
    if (!stop) throw new NotFoundException('Point de livraison introuvable.');
    return {
      position: { lat: stop.lat, lng: stop.lng },
      etaAt: recipient.etaAt,
      departureAt: tour.departureAt,
      positionConfirmedAt: recipient.positionConfirmedAt,
    };
  }

  async updateStop(id: string, point: TourPoint) {
    const { recipient, tour } = await this.activeRecipient(id);
    // Modifier uniquement ce point dans la version courante, sous verrou.
    await this.db.transaction(async (manager) => {
      const current = await manager.findOne(Tour, {
        where: { id: tour.id, status: 'assigned' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current)
        throw new NotFoundException('Ce lien de livraison a expiré.');
      const stop = current.details.stops.find(
        (item) => item.id === recipient.stopId,
      );
      if (!stop) throw new NotFoundException('Point de livraison introuvable.');
      await manager.update(
        TourRecipient,
        { id },
        { positionConfirmedAt: new Date() },
      );
      if (stop.lat === point.lat && stop.lng === point.lng) return;
      current.details.stops = current.details.stops.map((stop) =>
        stop.id === recipient.stopId
          ? { ...stop, lat: point.lat, lng: point.lng }
          : stop,
      );
      await manager.update(
        Tour,
        { id: current.id },
        { details: current.details },
      );
      await manager.update(
        TourRecipient,
        { tourId: current.id },
        { etaAt: null },
      );
    });
    return { saved: true };
  }

  private smsEnabled() {
    return ['twilio', 'africastalking', 'textbee'].includes(
      this.config.get<string>('SMS_PROVIDER') ?? '',
    );
  }

  @Cron('*/20 * * * * *', { waitForCompletion: true })
  async sendNotices() {
    if (!this.smsEnabled()) return;
    const job = await this.db.transaction(async (manager) => {
      const row = await manager
        .createQueryBuilder(TourRecipient, 'recipient')
        .where('recipient.sms = :state', { state: 'pending' })
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .getOne();
      if (row)
        await manager.update(TourRecipient, { id: row.id }, { sms: 'sending' });
      return row;
    });
    if (!job) return;
    let sent = false;
    try {
      const tour = await this.tours.findOneBy({
        id: job.tourId,
        status: 'assigned',
      });
      const stop = tour?.details.stops.find((item) => item.id === job.stopId);
      if (tour && stop && +tour.departureAt + 86400000 >= Date.now()) {
        const url = new URL(
          '/livraison-programmee',
          this.config.get<string>('CLIENT_URL') || 'https://www.fasofree.site',
        );
        url.hash = job.id;
        const slot = job.etaAt
          ? 'Remise estimée vers ' + time.format(job.etaAt)
          : 'Tournée prévue le ' +
            time.format(tour.departureAt) +
            '. Heure de remise à confirmer';
        sent = await this.sms.sendSms(
          stop.phone,
          'Koliwa : ' + slot + '. Confirme ton point GPS : ' + url.toString(),
        );
      }
    } finally {
      await this.recipients.update(
        { id: job.id },
        { sms: sent ? 'sent' : 'failed' },
      );
    }
  }
}
