import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AddDashboardWorkspace1795900000000 } from '../../database/migrations/1795900000000-add-dashboard-workspace';
import { DispatchService } from '../dispatch/dispatch.service';
import {
  P2P_GPS_MAX_AGE_MS,
  P2P_WAVE_RADII_KM,
} from '../dispatch/delivery-rules';
import { GeoDispatchService } from '../orders/dispatch.service';
import { EmailService } from '../notifications/email.service';
import { NotificationStoreService } from '../notifications/notification-store.service';
import { Order } from '../orders/entities/order.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/entities/user-role.enum';
import { financeSeriesSql } from './dashboard-finance-series';
import {
  ActivateDto,
  BroadcastDto,
  ChatDto,
  InviteDto,
  StaffUpdateDto,
} from './dashboard.dto';
import {
  APP_GROUPS,
  APP_PATHS,
  CASE_SEATS,
  DELIVERY_SEATS,
  DIFFUSION_SEATS,
  HOME,
  Principal,
  Seat,
  Team,
  seatFor,
} from './dashboard-policy';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNELS: Record<string, Seat[]> = {
  general: ['ceo', 'operations', 'support', 'finance', 'marketing', 'tech'],
  operations: ['ceo', 'operations'],
  support: ['ceo', 'support'],
  finance: ['ceo', 'finance'],
  marketing: ['ceo', 'marketing'],
  tech: ['ceo', 'tech'],
};
const orderColumns = `o.id, o."trackingReference" AS reference, o.status, o."createdAt", o."updatedAt",
  o."driverId", o."p2pDispatchWave" AS wave, o."nextP2pDispatchAt" AS "nextWaveAt",
  o."paymentTransactionRef" IS NOT NULL AS "hasPaymentReference", o."dispatchedAt", o."assignedAt",
  o."pickupArrival"->>'at' AS "pickupArrivedAt", o."dropoffArrival"->>'at' AS "dropoffArrivedAt",
  o."deliveredAt", o."clientValidatedAt", o."driverValidatedAt", c."ownerId", c.reason, c."reportedAt", c."resolvedAt", c."escalatedAt"`;
// Une course payée sans livreur est à traiter dès sa création : elle apparaît
// dans la file au prochain rafraîchissement (15 s), sans attendre la fin des
// vagues de dispatch.
const unassigned = `o.status IN ('PAID', 'READY_FOR_PICKUP') AND o."driverId" IS NULL
  AND o."deliveryProviderId" IS NULL`;
const exhausted = `${unassigned} AND o."p2pDispatchWave" >= ${P2P_WAVE_RADII_KM.length}
  AND o."nextP2pDispatchAt" IS NULL`;

@Injectable()
export class DashboardService implements OnModuleInit {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService,
    private readonly email: EmailService,
    private readonly dispatch: DispatchService,
    private readonly geo: GeoDispatchService,
    private readonly notificationStore: NotificationStoreService,
  ) {}

  async onModuleInit() {
    // En développement synchronisé, TypeORM ignore les migrations. Ces
    // tables SQL doivent alors être préparées après la synchronisation.
    if (
      !this.db.options.synchronize ||
      this.config.get('NODE_ENV') === 'production'
    )
      return;
    const runner = this.db.createQueryRunner();
    try {
      await new AddDashboardWorkspace1795900000000().up(runner);
    } finally {
      await runner.release();
    }
  }

  async profile(principal: Principal, required?: Seat[]) {
    const [row] = await this.db.query(
      `
      SELECT u.id, u."fullName", u.email, u.role, s.team FROM users u
      LEFT JOIN dashboard_staff s ON s."userId" = u.id WHERE u.id = $1 AND u."isActive" AND u."isEmailVerified"
    `,
      [principal.userId],
    );
    const seat = row && seatFor(row.role, row.team);
    if (!seat || (required && !required.includes(seat)))
      throw new ForbiddenException('Accès réservé au métier autorisé.');
    return {
      id: row.id as string,
      fullName: row.fullName as string,
      email: row.email as string,
      seat,
      canReviewDriverApplications: [UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.SUPPORT].includes(row.role),
      home: HOME[seat],
    };
  }

  private audit(
    tx: EntityManager,
    actor: string,
    action: string,
    subject: string,
  ) {
    return tx.query(
      'INSERT INTO dashboard_actions ("actorId", action, subject) VALUES ($1,$2,$3)',
      [actor, action, subject],
    );
  }

  async members(principal: Principal) {
    const actor = await this.profile(principal);
    const users = await this.db.query(`
      SELECT u.id, u."fullName", u.role, u."isActive", s.team,${actor.seat === 'ceo' ? ' u.email' : ' NULL AS email'}
      FROM users u LEFT JOIN dashboard_staff s ON s."userId" = u.id
      WHERE (s."userId" IS NOT NULL OR u.role::text IN ('super_admin','admin','support'))
        AND (${actor.seat === 'ceo' ? 'TRUE' : 'u."isActive"'})
      ORDER BY u."fullName" LIMIT 250
    `);
    const members = users.flatMap((row) => {
      const seat = seatFor(row.role, row.team);
      return seat
        ? [
            {
              id: row.id,
              name: row.fullName,
              seat,
              email: row.email,
              manageable: row.role === UserRole.STAFF,
              active: row.isActive,
            },
          ]
        : [];
    });
    const invitations =
      actor.seat === 'ceo'
        ? await this.db.query(`
      SELECT id,email,team,"createdAt","expiresAt","usedAt" FROM dashboard_invites
      ORDER BY "createdAt" DESC LIMIT 30
    `)
        : [];
    return { members, invitations };
  }

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  async invite(principal: Principal, dto: InviteDto) {
    const actor = await this.profile(principal, ['ceo']);
    const email = dto.email.trim().toLowerCase();
    const base =
      this.config.get<string>('DASHBOARD_URL') ||
      (this.config.get('NODE_ENV') === 'production'
        ? 'https://koliwa-equipe.vercel.app'
        : 'http://127.0.0.1:5373');
    let link: URL;
    try {
      link = new URL('/invitation', base);
      const local =
        this.config.get('NODE_ENV') !== 'production' &&
        ['127.0.0.1', 'localhost'].includes(link.hostname);
      if (
        link.username ||
        link.password ||
        (link.protocol !== 'https:' && !(local && link.protocol === 'http:'))
      )
        throw new Error();
    } catch {
      throw new ServiceUnavailableException(
        'Configurez l’adresse HTTPS du dashboard pour envoyer les invitations.',
      );
    }
    const token = randomBytes(32).toString('hex');
    link.hash = token;
    await this.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [email]);
      if (
        (
          await tx.query(
            'SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1',
            [email],
          )
        ).length
      ) {
        throw new ConflictException(
          'Cette adresse correspond déjà à un compte Koliwa.',
        );
      }
      await tx.query(
        'UPDATE dashboard_invites SET "usedAt" = NOW() WHERE email = $1 AND "usedAt" IS NULL',
        [email],
      );
      await tx.query(
        `INSERT INTO dashboard_invites (email,team,"tokenHash","createdBy","expiresAt")
        VALUES ($1,$2,$3,$4,NOW() + interval '48 hours')`,
        [email, dto.team, this.hash(token), actor.id],
      );
      await this.audit(tx, actor.id, 'staff_invited', email);
    });
    if (dto.delivery === 'link') return { sent: false, link: link.href };

    const sent = await this.email.sendEmail(
      email,
      'Votre invitation Koliwa Équipe',
      '<p>Vous avez été invité à rejoindre Koliwa Équipe.</p><p><a href="' +
        link.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;') +
        '">Activer mon compte</a></p><p>Ce lien individuel expire dans 48 heures.</p>',
    );
    return { sent, ...(sent ? {} : { link: link.href }) };
  }

  async activate(dto: ActivateDto) {
    if (
      dto.fullName.trim().length < 2 ||
      Buffer.byteLength(dto.password, 'utf8') > 72
    )
      throw new BadRequestException(
        'Vérifiez votre nom et votre mot de passe.',
      );
    const hash = this.hash(dto.token);
    const [candidate] = await this.db.query(
      'SELECT email FROM dashboard_invites WHERE "tokenHash" = $1 AND "usedAt" IS NULL AND "expiresAt" > NOW()',
      [hash],
    );
    if (!candidate)
      throw new NotFoundException('Invitation expirée ou déjà utilisée.');
    const passwordHash = await bcrypt.hash(dto.password, 12);
    try {
      await this.db.transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          candidate.email,
        ]);
        const [invite] = await tx.query(
          'SELECT * FROM dashboard_invites WHERE "tokenHash" = $1 AND "usedAt" IS NULL AND "expiresAt" > NOW() FOR UPDATE',
          [hash],
        );
        if (!invite)
          throw new NotFoundException('Invitation expirée ou déjà utilisée.');
        if (
          (
            await tx.query(
              'SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1',
              [invite.email],
            )
          ).length
        ) {
          throw new ConflictException(
            'Cette adresse correspond déjà à un compte Koliwa.',
          );
        }
        const users = tx.getRepository(User);
        const user = await users.save(
          users.create({
            fullName: dto.fullName.trim(),
            email: invite.email,
            passwordHash,
            role: UserRole.STAFF,
            isActive: true,
            isEmailVerified: true,
          }),
        );
        await tx.query(
          'INSERT INTO dashboard_staff ("userId",team) VALUES ($1,$2)',
          [user.id, invite.team],
        );
        await tx.query(
          'UPDATE dashboard_invites SET "usedAt" = NOW() WHERE id = $1',
          [invite.id],
        );
        await this.audit(tx, user.id, 'staff_activated', user.id);
      });
    } catch (error) {
      if (error?.code === '23505')
        throw new ConflictException(
          'Cette adresse correspond déjà à un compte Koliwa.',
        );
      throw error;
    }
    return { activated: true, email: candidate.email };
  }

  async updateStaff(principal: Principal, id: string, dto: StaffUpdateDto) {
    const actor = await this.profile(principal, ['ceo']);
    await this.db.transaction(async (tx) => {
      const user = await tx.findOne(User, {
        where: { id, role: UserRole.STAFF },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !user ||
        !(
          await tx.query('SELECT 1 FROM dashboard_staff WHERE "userId" = $1', [
            id,
          ])
        ).length
      )
        throw new NotFoundException('Membre introuvable.');
      await tx.update(User, { id }, { isActive: dto.active });
      await tx.query(
        'UPDATE dashboard_staff SET team = $2 WHERE "userId" = $1',
        [id, dto.team],
      );
      await this.audit(
        tx,
        actor.id,
        dto.active ? 'staff_access_updated' : 'staff_disabled',
        id,
      );
    });
    return { updated: true };
  }

  async deliveries(principal: Principal, view = 'all', search = '') {
    const actor = await this.profile(principal, DELIVERY_SEATS);
    if (
      !['all', 'queue', 'incidents', 'escalated'].includes(view) ||
      typeof search !== 'string' ||
      search.length > 60
    )
      throw new BadRequestException();
    if (view === 'escalated' && actor.seat !== 'ceo')
      throw new ForbiddenException();
    const extra =
      actor.seat === 'tech'
        ? ''
        : `, o."pickupLocation"->>'address' AS pickup, o."dropoffLocation"->>'address' AS destination`;
    return this.db.query(
      `
      SELECT ${orderColumns}${extra},
        CASE WHEN c."reportedAt" IS NOT NULL AND c."resolvedAt" IS NULL THEN 'incident'
          WHEN ${unassigned} AND c."resolvedAt" IS NULL THEN 'unassigned'
          WHEN o.status = 'DELIVERED_PENDING_CONFIRMATION' AND o."driverValidatedAt" < NOW() - interval '30 minutes'
           AND c."resolvedAt" IS NULL THEN 'handoff' END AS alert
      FROM orders o LEFT JOIN dashboard_cases c ON c."orderId" = o.id
      WHERE o."orderType" = 'P2P_DELIVERY' AND (
        $1 = 'all' OR ($1 = 'incidents' AND c."reportedAt" IS NOT NULL AND c."resolvedAt" IS NULL) OR
        ($1 = 'escalated' AND c."escalatedAt" IS NOT NULL AND c."resolvedAt" IS NULL) OR
        ($1 = 'queue' AND c."resolvedAt" IS NULL AND
          (c."reportedAt" IS NOT NULL OR (${unassigned}) OR
           (o.status = 'DELIVERED_PENDING_CONFIRMATION' AND o."driverValidatedAt" < NOW() - interval '30 minutes')))
      ) AND ($2 = '' OR STRPOS(LOWER(COALESCE(o."trackingReference", o.id::text)), LOWER($2)) > 0)
      ORDER BY
        CASE WHEN $1 = 'queue' THEN
          CASE WHEN c."reportedAt" IS NOT NULL THEN 0 WHEN (${unassigned}) THEN 1 ELSE 2 END
        ELSE 0 END,
        CASE WHEN $1 = 'queue' THEN COALESCE(c."reportedAt", o."updatedAt") END ASC,
        CASE WHEN $1 = 'all' THEN o."createdAt" ELSE COALESCE(c."reportedAt", o."updatedAt") END DESC
      LIMIT 100
    `,
      [view, search.trim()],
    );
  }

  async delivery(principal: Principal, id: string) {
    const actor = await this.profile(principal, DELIVERY_SEATS);
    const canSeeContact = CASE_SEATS.includes(actor.seat);
    const [order] = await this.db.query(
      `
      SELECT ${orderColumns}, o."dispatchCandidates" AS offers,
        ${canSeeContact ? 'o."pickupLocation" AS pickup, o."dropoffLocation" AS destination, c.details' : 'NULL AS pickup, NULL AS destination, NULL AS details'}
      FROM orders o LEFT JOIN dashboard_cases c ON c."orderId" = o.id
      WHERE o.id = $1 AND o."orderType" = 'P2P_DELIVERY'
    `,
      [id],
    );
    if (!order) throw new NotFoundException('Livraison introuvable.');
    const { offers, ...visible } = order;
    const waves = Array.from(
      new Set<string>(
        (offers ?? []).map((offer) => offer.notifiedAt).filter(Boolean),
      ),
    ).map((at) => ({
      at,
      recipients: offers.filter((offer) => offer.notifiedAt === at).length,
    }));
    const location =
      canSeeContact && order.driverId
        ? await this.geo.getDriverLocation(order.driverId)
        : null;
    return {
      ...visible,
      waves,
      radius: P2P_WAVE_RADII_KM[order.wave - 1] ?? null,
      location,
    };
  }

  async workCase(principal: Principal, id: string, resolve = false) {
    const actor = await this.profile(principal, CASE_SEATS);
    return this.db.transaction(async (tx) => {
      const order = await tx.findOne(Order, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (order?.orderType !== 'P2P_DELIVERY')
        throw new NotFoundException('Livraison introuvable.');
      const [current] = await tx.query(
        'SELECT * FROM dashboard_cases WHERE "orderId" = $1 FOR UPDATE',
        [id],
      );
      if (current?.resolvedAt)
        throw new ConflictException('Ce dossier est déjà résolu.');
      if (
        current?.ownerId &&
        current.ownerId !== actor.id &&
        actor.seat !== 'ceo'
      )
        throw new ConflictException('Un autre membre traite déjà ce dossier.');
      if (resolve && !current?.ownerId)
        throw new ConflictException(
          'Prenez le dossier en charge avant de le résoudre.',
        );
      await tx.query(
        `INSERT INTO dashboard_cases ("orderId","ownerId","resolvedAt") VALUES ($1,$2,${resolve ? 'NOW()' : 'NULL'})
        ON CONFLICT ("orderId") DO UPDATE SET "ownerId" = COALESCE(dashboard_cases."ownerId",EXCLUDED."ownerId"), "resolvedAt" = EXCLUDED."resolvedAt"`,
        [id, actor.id],
      );
      await this.audit(
        tx,
        actor.id,
        resolve ? 'case_resolved' : 'case_claimed',
        id,
      );
      return { updated: true };
    });
  }

  async escalate(principal: Principal, id: string) {
    const actor = await this.profile(principal, CASE_SEATS);
    return this.db.transaction(async (tx) => {
      const [changed] = await tx.query(
        `WITH updated AS (
        UPDATE dashboard_cases SET "escalatedAt" = NOW()
        WHERE "orderId" = $1 AND ("ownerId" = $2 OR $3) AND "ownerId" IS NOT NULL
          AND "resolvedAt" IS NULL AND "escalatedAt" IS NULL RETURNING "orderId"
      ) SELECT * FROM updated`,
        [id, actor.id, actor.seat === 'ceo'],
      );
      if (!changed)
        throw new ConflictException(
          'Prenez en charge un dossier ouvert avant de le transmettre.',
        );
      await this.audit(tx, actor.id, 'case_escalated', id);
      return { updated: true };
    });
  }

  async drivers(principal: Principal, orderId?: string) {
    await this.profile(principal, ['ceo', 'operations']);
    let candidates: { driverId: string }[] | undefined;
    if (orderId) {
      const order = await this.delivery(principal, orderId);
      if (
        !order.pickup ||
        !Number.isFinite(order.pickup.latitude) ||
        !Number.isFinite(order.pickup.longitude)
      )
        return [];
      candidates = await this.geo.findNearbyActiveDrivers(
        order.pickup.latitude,
        order.pickup.longitude,
        10,
        50,
        P2P_GPS_MAX_AGE_MS,
      );
      if (!candidates.length) return [];
    }
    const users = await this.db.query(
      `
      SELECT id, "fullName" AS name, "isOnline" AS online, "isAvailable" AS available FROM users
      WHERE "isActive" AND role::text IN ('driver','courier') AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[]))
      ORDER BY "isOnline" DESC, "isAvailable" DESC, "fullName" LIMIT 75
    `,
      [candidates?.map((candidate) => candidate.driverId) ?? null],
    );
    return Promise.all(
      users.map(async (driver) => ({
        ...driver,
        location: await this.geo.getDriverLocation(driver.id),
      })),
    );
  }

  async assign(
    principal: Principal,
    orderId: string,
    driverId: string,
    replaceDriverId?: string,
  ) {
    const actor = await this.profile(principal, ['ceo', 'operations']);
    const driver = (await this.drivers(principal, orderId)).find(
      (item) => item.id === driverId,
    );
    if (
      !driver?.online ||
      !driver.available ||
      !driver.location ||
      Date.now() - driver.location.updatedAt > P2P_GPS_MAX_AGE_MS
    ) {
      throw new ConflictException(
        'Ce livreur doit être disponible et partager une position récente.',
      );
    }
    await this.dispatch.assignDriverToOrder(
      orderId,
      driverId,
      undefined,
      undefined,
      replaceDriverId,
    );
    await this.audit(
      this.db.manager,
      actor.id,
      replaceDriverId ? 'driver_reassigned' : 'driver_assigned',
      orderId,
    );
    return { assigned: true };
  }

  async overview(principal: Principal) {
    await this.profile(principal, ['ceo', 'finance']);
    const metrics = await this.db.query(`
      SELECT COUNT(*) FILTER (WHERE t.status::text IN ('success','refund_pending','refunded'))::int AS paid,
        COUNT(*) FILTER (WHERE o.status IN ('COMPLETED','DELIVERED'))::int AS done,
        COUNT(*) FILTER (WHERE o.status = 'CANCELLED')::int AS cancelled,
        COUNT(*) FILTER (WHERE ${unassigned})::int AS unassigned,
        COUNT(*) FILTER (WHERE c."reportedAt" IS NOT NULL AND c."resolvedAt" IS NULL)::int AS incidents,
        ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (o."assignedAt" - o."createdAt")) / 60)
          FILTER (WHERE o."assignedAt" IS NOT NULL))::numeric, 1) AS "medianSearchMinutes",
        COALESCE(SUM(t.amount) FILTER (WHERE t.status::text IN ('success','refund_pending','refunded')),0) AS collected,
        COALESCE(SUM(t.amount) FILTER (WHERE t.status::text = 'refunded'),0) AS refunded,
        COALESCE(SUM(o."deliveryFee") FILTER (WHERE o.status IN ('DELIVERED','COMPLETED')),0) AS "deliveryFees",
        COALESCE(SUM(o."driverCommissionAmount") FILTER (WHERE o.status IN ('DELIVERED','COMPLETED')),0) AS commission,
        COALESCE(SUM(GREATEST(o."deliveryFee" - COALESCE(o."driverCommissionAmount",0),0))
          FILTER (WHERE o.status IN ('DELIVERED','COMPLETED') AND o."driverId" IS NOT NULL),0) AS "driverNet"
      FROM orders o LEFT JOIN dashboard_cases c ON c."orderId" = o.id
      LEFT JOIN transactions t ON t.reference = o."paymentTransactionRef" AND t."orderId" = o.id
      WHERE o."orderType" = 'P2P_DELIVERY' AND o."createdAt" >= DATE_TRUNC('day',NOW() AT TIME ZONE 'UTC')
    `);
    const coverage = await this.db.query(`
      SELECT o."p2pDispatchWave" AS wave, COUNT(*)::int AS courses
      FROM orders o WHERE o."orderType" = 'P2P_DELIVERY' AND o."driverId" IS NOT NULL
      AND o."createdAt" >= DATE_TRUNC('day',NOW() AT TIME ZONE 'UTC') GROUP BY 1 ORDER BY 1
    `);
    const [[decisions], activity] = await Promise.all([
      this.db.query(
        `SELECT COUNT(*)::int AS count FROM dashboard_cases WHERE "resolvedAt" IS NULL AND "escalatedAt" IS NOT NULL`,
      ),
      this.db.query(`
        WITH period AS (
          SELECT DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC') AS today
        ), daily AS (
          SELECT o."createdAt"::date AS day,
            COUNT(*)::int AS created,
            COUNT(*) FILTER (WHERE o.status IN ('COMPLETED','DELIVERED'))::int AS completed,
            COUNT(*) FILTER (WHERE o.status = 'CANCELLED')::int AS cancelled,
            COUNT(*) FILTER (WHERE o.status = 'FAILED')::int AS failed
          FROM orders o CROSS JOIN period p
          WHERE o."orderType" = 'P2P_DELIVERY'
            AND o."createdAt" >= p.today - interval '13 days'
            AND o."createdAt" < p.today + interval '1 day'
          GROUP BY 1
        )
        SELECT TO_CHAR(g.day, 'YYYY-MM-DD') AS day,
          COALESCE(d.created, 0) AS created, COALESCE(d.completed, 0) AS completed,
          COALESCE(d.cancelled, 0) AS cancelled, COALESCE(d.failed, 0) AS failed
        FROM period p
        CROSS JOIN LATERAL GENERATE_SERIES(p.today - interval '13 days', p.today, interval '1 day') AS g(day)
        LEFT JOIN daily d ON d.day = g.day::date
        ORDER BY g.day
      `),
    ]);
    return {
      ...metrics[0],
      decisions: decisions.count,
      activity,
      coverage: coverage.map((row) => ({
        radius: P2P_WAVE_RADII_KM[row.wave - 1] ?? null,
        courses: row.courses,
      })),
    };
  }

  async finance(principal: Principal) {
    await this.profile(principal, ['ceo', 'finance']);
    const [payments, payouts, series] = await Promise.all([
      this.db
        .query(`SELECT t.id, t.reference, t.status::text AS status, t.amount, t."processedAt" AS date,
        o."trackingReference" AS "orderReference", t."paymentMethod"::text AS method
        FROM transactions t JOIN orders o ON o.id = t."orderId" AND o."orderType" = 'P2P_DELIVERY'
        ORDER BY t."processedAt" DESC LIMIT 40`),
      this.db
        .query(`SELECT p.id, p.status, p."netAmount" AS amount, p."createdAt" AS date, u."fullName" AS name
        FROM payout_requests p LEFT JOIN users u ON u.id::text = p."userId"
        WHERE UPPER(p."userRole") IN ('DRIVER','COURIER') ORDER BY p."createdAt" DESC LIMIT 40`),
      this.db.query(financeSeriesSql),
    ]);
    return { payments, payouts, series };
  }

  private async chatScope(principal: Principal, scope: string) {
    const actor = await this.profile(principal);
    if (CHANNELS[scope]?.includes?.(actor.seat)) return { actor, key: scope };
    if (scope.startsWith('dm:')) {
      const other = scope.slice(3);
      if (!UUID.test(other) || actor.id === other)
        throw new NotFoundException('Destinataire introuvable.');
      await this.profile({ userId: other, role: UserRole.STAFF });
      return { actor, key: 'dm:' + [actor.id, other].sort().join(':') };
    }
    if (scope.startsWith('course:') && CASE_SEATS.includes(actor.seat)) {
      const orderId = scope.slice(7);
      if (!UUID.test(orderId))
        throw new NotFoundException('Livraison introuvable.');
      await this.delivery(principal, orderId);
      return { actor, key: scope };
    }
    throw new ForbiddenException('Canal indisponible pour votre poste.');
  }

  async messages(principal: Principal, scope: string) {
    const { key } = await this.chatScope(principal, scope);
    const rows = await this.db.query(
      `
      SELECT m.id, m."authorId", m.body, m."createdAt", u."fullName" AS author
      FROM dashboard_messages m JOIN users u ON u.id = m."authorId"
      WHERE m.scope = $1 ORDER BY m."createdAt" DESC, m.id DESC LIMIT 100
    `,
      [key],
    );
    return rows.reverse();
  }

  async sendMessage(principal: Principal, dto: ChatDto) {
    const { actor, key } = await this.chatScope(principal, dto.scope);
    if (!dto.body.trim())
      throw new BadRequestException('Saisissez un message.');
    await this.db.query(
      'INSERT INTO dashboard_messages (scope,"authorId",body) VALUES ($1,$2,$3)',
      [key, actor.id, dto.body.trim()],
    );
    return { sent: true };
  }

  async inbox(principal: Principal) {
    const actor = await this.profile(principal);
    const keys = Object.entries(CHANNELS)
      .filter(([, seats]) => seats.includes(actor.seat))
      .map(([key]) => key);
    const messages = await this.db.query(
      `
      SELECT * FROM (
        SELECT DISTINCT ON (m.scope) m.id, m."createdAt", m."authorId",
          CASE WHEN m.scope LIKE 'dm:%' THEN 'dm:' || CASE WHEN split_part(m.scope,':',2) = $1 THEN split_part(m.scope,':',3) ELSE split_part(m.scope,':',2) END
            ELSE m.scope END AS scope, u."fullName" AS author
        FROM dashboard_messages m JOIN users u ON u.id = m."authorId"
        WHERE m.scope = ANY($2::text[]) OR (m.scope LIKE 'dm:%' AND $1 IN (split_part(m.scope,':',2),split_part(m.scope,':',3)))
        ORDER BY m.scope, m."createdAt" DESC, m.id DESC
      ) latest ORDER BY "createdAt" DESC LIMIT 50
    `,
      [actor.id, keys],
    );
    if (!CASE_SEATS.includes(actor.seat)) return messages;
    const incidents = await this.db.query(
      `
      SELECT ("orderId"::text || ':' || "reportedAt"::text) AS id, "reportedAt" AS "createdAt",
        'incident:' || "orderId"::text AS scope
      FROM dashboard_cases WHERE "reportedAt" IS NOT NULL AND "resolvedAt" IS NULL
        AND ("ownerId" IS NULL OR "ownerId" = $1) ORDER BY "reportedAt" DESC LIMIT 20
    `,
      [actor.id],
    );
    return [...messages, ...incidents];
  }

  private validateBroadcast(seat: Seat, dto: BroadcastDto) {
    const roles: readonly string[] = APP_GROUPS[dto.app];
    const paths: readonly string[] = APP_PATHS[dto.app];
    if (
      !roles ||
      (seat === 'operations' && dto.app !== 'pro') ||
      (seat === 'support' && dto.audience !== 'person')
    )
      throw new ForbiddenException(
        'Cette audience ne relève pas de votre poste.',
      );
    if (
      (dto.audience === 'group' && !roles.includes(dto.target ?? '')) ||
      (dto.audience === 'person' && !UUID.test(dto.target ?? '')) ||
      (dto.audience === 'all' && dto.target) ||
      (dto.path && !paths.includes(dto.path))
    )
      throw new BadRequestException('Cible ou page de destination invalide.');
    return roles;
  }

  private recipientFilter(
    dto: Pick<BroadcastDto, 'app' | 'audience' | 'target'>,
  ) {
    return [APP_GROUPS[dto.app], dto.audience, dto.target ?? null];
  }

  private readonly recipientSql = `u."isActive" AND u.role::text = ANY($1::text[])
    AND ($2 = 'all' OR ($2 = 'group' AND u.role::text = $3) OR ($2 = 'person' AND u.id::text = $3))`;

  async recipients(
    principal: Principal,
    app: BroadcastDto['app'],
    term: string,
  ) {
    const actor = await this.profile(principal, DIFFUSION_SEATS);
    if (
      !['client', 'pro'].includes(app) ||
      (actor.seat === 'operations' && app !== 'pro')
    )
      throw new ForbiddenException();
    if (term.trim().length < 3 || term.length > 100) return [];
    return this.db.query(
      `SELECT u.id, u."fullName" AS name, u.role FROM users u WHERE u."isActive"
      AND u.role::text = ANY($1::text[]) AND (STRPOS(LOWER(u."fullName"),LOWER($2)) > 0 OR LOWER(u.email) = LOWER($2))
      ORDER BY u."fullName" LIMIT 20`,
      [APP_GROUPS[app], term.trim()],
    );
  }

  async previewBroadcast(principal: Principal, dto: BroadcastDto) {
    const actor = await this.profile(principal, DIFFUSION_SEATS);
    this.validateBroadcast(actor.seat, dto);
    const [row] = await this.db.query(
      `SELECT COUNT(*)::int AS count FROM users u WHERE ${this.recipientSql}`,
      this.recipientFilter(dto),
    );
    return row;
  }

  async createBroadcast(principal: Principal, dto: BroadcastDto) {
    const actor = await this.profile(principal, DIFFUSION_SEATS);
    this.validateBroadcast(actor.seat, dto);
    if (dto.title.trim().length < 3 || dto.body.trim().length < 3)
      throw new BadRequestException('Le titre et le message sont requis.');
    const date = dto.scheduledAt ? new Date(dto.scheduledAt) : new Date();
    const { count } = await this.previewBroadcast(principal, dto);
    if (!count)
      throw new BadRequestException('Aucun destinataire ne correspond.');
    const id = dto.requestId || randomUUID();
    await this.db.transaction(async (tx) => {
      const [created] = await tx.query(
        `INSERT INTO dashboard_broadcasts
        (id,"authorId",app,audience,target,title,body,path,"scheduledAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (id) DO NOTHING RETURNING id`,
        [
          id,
          actor.id,
          dto.app,
          dto.audience,
          dto.target || null,
          dto.title.trim(),
          dto.body.trim(),
          dto.path || null,
          date,
        ],
      );
      if (created) return this.audit(tx, actor.id, 'broadcast_created', id);
      const [existing] = await tx.query(
        'SELECT "authorId",app,audience,target,title,body,path,"scheduledAt" FROM dashboard_broadcasts WHERE id = $1',
        [id],
      );
      if (
        !existing ||
        existing.authorId !== actor.id ||
        existing.app !== dto.app ||
        existing.audience !== dto.audience ||
        existing.target !== (dto.target || null) ||
        existing.title !== dto.title.trim() ||
        existing.body !== dto.body.trim() ||
        existing.path !== (dto.path || null) ||
        (dto.scheduledAt &&
          new Date(existing.scheduledAt).getTime() !== date.getTime())
      ) {
        throw new ConflictException(
          'Cette référence correspond déjà à une diffusion.',
        );
      }
    });
    if (date.getTime() <= Date.now()) {
      try {
        await this.publish(id);
      } catch {
        this.logger.warn(
          'La diffusion enregistrée sera reprise par la tâche planifiée.',
        );
      }
    }
    return { id, queued: true };
  }

  async broadcasts(principal: Principal) {
    const actor = await this.profile(principal, DIFFUSION_SEATS);
    return this.db.query(
      `SELECT b.id, b.app,b.audience,b.title,b.body,b."createdAt",b."scheduledAt",b."sentAt",b."cancelledAt",b.recipients,
        u."fullName" AS author FROM dashboard_broadcasts b JOIN users u ON u.id = b."authorId"
      WHERE $1 = 'ceo' OR b."authorId" = $2 OR ($1 = 'marketing' AND b.audience <> 'person')
        OR ($1 = 'operations' AND b.app = 'pro' AND b.audience <> 'person')
      ORDER BY b."createdAt" DESC LIMIT 70`,
      [actor.seat, actor.id],
    );
  }

  @Cron('*/15 * * * * *')
  async publishDue() {
    try {
      const due = await this.db
        .query(`SELECT id FROM dashboard_broadcasts WHERE "sentAt" IS NULL AND "cancelledAt" IS NULL
        AND "scheduledAt" <= NOW() ORDER BY "scheduledAt" LIMIT 20`);
      for (const row of due) {
        try {
          await this.publish(row.id);
        } catch {
          this.logger.warn(`La diffusion ${row.id} reste en attente de publication.`);
        }
      }
    } catch (error) {
      this.logger.warn(
        'Diffusions en attente. Vérifiez la disponibilité de la base et la migration dashboard.',
      );
    }
  }

  private async publish(id: string) {
    const delivery = await this.db.transaction(async (tx) => {
      const [row] = await tx.query(
        `SELECT * FROM dashboard_broadcasts WHERE id = $1 AND "sentAt" IS NULL AND "cancelledAt" IS NULL
        AND "scheduledAt" <= NOW() FOR UPDATE SKIP LOCKED`,
        [id],
      );
      if (!row) return;
      const [author] = await tx.query(
        `SELECT u.role, s.team FROM users u LEFT JOIN dashboard_staff s ON s."userId" = u.id
        WHERE u.id = $1 AND u."isActive" AND u."isEmailVerified"`,
        [row.authorId],
      );
      const seat = author && seatFor(author.role, author.team as Team);
      try {
        if (!seat || !DIFFUSION_SEATS.includes(seat))
          throw new ForbiddenException();
        this.validateBroadcast(seat, row);
      } catch {
        await tx.query(
          'UPDATE dashboard_broadcasts SET "cancelledAt" = NOW() WHERE id = $1',
          [id],
        );
        return;
      }
      const recipients: { userId: string }[] = await tx.query(
        `INSERT INTO notifications ("userId",type,title,body,"actionUrl")
          SELECT u.id,'SYSTEM',$4,$5,$6 FROM users u WHERE ${this.recipientSql}
        RETURNING "userId"`,
        [...this.recipientFilter(row), row.title, row.body, row.path],
      );
      await tx.query(
        'UPDATE dashboard_broadcasts SET "sentAt" = NOW(), recipients = $2 WHERE id = $1',
        [id, recipients.length],
      );
      return { app: row.app, title: row.title, body: row.body, path: row.path, recipients };
    });

    if (!delivery?.recipients.length || delivery.app !== 'client') return;
    // A notification must be readable when the device receives the push.
    for (let offset = 0; offset < delivery.recipients.length; offset += 100) {
      await this.notificationStore.pushToUsers(
        delivery.recipients.slice(offset, offset + 100).map(({ userId }) => userId),
        delivery.title,
        delivery.body,
        { type: 'IN_APP_NOTIFICATION', actionUrl: delivery.path || '/' },
      );
    }
  }
}
