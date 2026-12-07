import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../users/entities/user-role.enum';
import { DeliveryAgency } from '../dispatch/entities/delivery-agency.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { CreateTour } from './tour.dto';
import { Tour, TourRecipient } from './tour.entity';
import { ToursService } from './tours.service';

const first = '31c9dff0-9604-4742-9934-a44457ea6b0e';
const second = '31c9dff0-9604-4742-9934-a44457ea6b0f';
const point = { lat: 12.34, lng: -1.52, address: 'Repère test' };
const client = { userId: first, role: UserRole.CLIENT };

function payload(): CreateTour {
  return {
    id: first,
    title: 'Deux lots',
    departureAt: new Date(Date.now() + 3600000).toISOString(),
    pickup: point,
    stops: [first, second].map((id) => ({
      id,
      name: id,
      phone: '+22670000000',
      ...point,
    })),
    lots: [
      {
        name: 'Tissus',
        quantity: 3,
        weightKg: 2,
        allocations: [
          { stopId: first, quantity: 1 },
          { stopId: second, quantity: 2 },
        ],
      },
      {
        name: 'Livres',
        quantity: 2,
        weightKg: 1,
        allocations: [{ stopId: second, quantity: 2 }],
      },
    ],
    notifyRecipients: false,
  };
}

function setup() {
  const tours = { findOneBy: jest.fn().mockResolvedValue(null) };
  const recipients = { findOneBy: jest.fn() };
  const users = { findOneBy: jest.fn() };
  const db = { transaction: jest.fn().mockResolvedValue(undefined) };
  const service = new ToursService(
    tours as never,
    recipients as never,
    users as never,
    db as never,
    { get: jest.fn() } as never,
    {} as never,
    {} as never,
  );
  return { service, db, tours, recipients, users };
}

describe('Tournées programmées', () => {
  it('garde une seule fiche GPS pour plusieurs lots destinés à la même personne', async () => {
    const { service, db } = setup();
    await expect(service.create(client, payload())).resolves.toEqual({
      id: first,
    });
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it('refuse un colis manquant ou un point dupliqué dans un lot', async () => {
    const { service, db } = setup();
    const input = payload();
    input.lots[0].allocations[1].quantity = 1;
    await expect(service.create(client, input)).rejects.toThrow(
      BadRequestException,
    );
    input.lots[0].allocations[1] = { stopId: first, quantity: 2 };
    await expect(service.create(client, input)).rejects.toThrow(
      BadRequestException,
    );
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('réserve l’affectation aux opérations', async () => {
    const { service } = setup();
    await expect(service.assign(client, first, second)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each([true, false])('contrôle le dossier de la société avant affectation (vérifiée : %s)', async (verified) => {
    const { service, db, tours, users } = setup();
    const { id, departureAt, ...details } = payload();
    const direction = { userId: 'direction-test', role: UserRole.SUPER_ADMIN };
    tours.findOneBy.mockResolvedValue({
      id, details, departureAt: new Date(departureAt), status: 'requested', ownerId: first,
    });
    users.findOneBy.mockResolvedValue({ id: second, role: UserRole.AGENCY });
    const manager = {
      findOne: jest.fn().mockResolvedValue(verified ? { userId: second } : null),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      insert: jest.fn().mockResolvedValue(undefined),
    };
    db.transaction.mockImplementation(async (work) => work(manager));

    const assignment = service.assign(direction, id, second);
    if (verified) {
      await expect(assignment).resolves.toEqual({ id });
      expect(manager.update).toHaveBeenCalledWith(Tour, { id, status: 'requested' },
        expect.objectContaining({ status: 'assigned', providerId: second }));
      expect(manager.insert).toHaveBeenCalledWith(TourRecipient,
        details.stops.map(stop => ({ tourId: id, stopId: stop.id, sms: 'disabled', etaAt: null })));
      expect(manager.insert).toHaveBeenCalledWith(Notification, expect.objectContaining({ userId: second }));
      expect(manager.insert).toHaveBeenCalledWith(Notification, expect.objectContaining({ userId: first }));
    } else {
      await expect(assignment).rejects.toThrow(BadRequestException);
      expect(manager.update).not.toHaveBeenCalled();
      expect(manager.insert).not.toHaveBeenCalled();
    }
    expect(manager.findOne).toHaveBeenCalledWith(DeliveryAgency, expect.objectContaining({
      where: { userId: second, isActive: true, isVerified: true },
    }));
  });

  it('limite le lien SMS à la position de son destinataire', async () => {
    const { service, tours, recipients } = setup();
    const { id, departureAt, ...details } = payload();
    const assignedTour = {
      id,
      details,
      departureAt: new Date(departureAt),
      status: 'assigned',
    } as Tour;
    const recipient = {
      stopId: second,
      tourId: id,
      etaAt: null,
      positionConfirmedAt: null,
    } as TourRecipient;
    tours.findOneBy.mockResolvedValue(assignedTour);
    recipients.findOneBy.mockResolvedValue(recipient);
    await expect(service.publicStop(first)).resolves.toEqual({
      position: { lat: point.lat, lng: point.lng },
      etaAt: null,
      departureAt: assignedTour.departureAt,
      positionConfirmedAt: null,
    });
  });
});
