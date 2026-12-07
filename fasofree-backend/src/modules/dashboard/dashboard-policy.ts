import { UserRole } from '../users/entities/user-role.enum';

export const TEAMS = [
  'operations',
  'support',
  'finance',
  'marketing',
  'tech',
] as const;
export type Team = (typeof TEAMS)[number];
export type Seat = 'ceo' | Team;
export type Principal = { userId: string; role: UserRole };

export const HOME: Record<Seat, string> = {
  ceo: '/pilotage',
  operations: '/a-traiter',
  support: '/incidents',
  finance: '/finance',
  marketing: '/diffusions',
  tech: '/diagnostic',
};

export const DELIVERY_SEATS: Seat[] = ['ceo', 'operations', 'support', 'tech'];
export const DIFFUSION_SEATS: Seat[] = [
  'ceo',
  'operations',
  'support',
  'marketing',
];
export const CASE_SEATS: Seat[] = ['ceo', 'operations', 'support'];
export const APP_GROUPS = {
  client: ['client', 'business_admin'],
  pro: ['courier', 'driver'],
} as const;
export const APP_PATHS = {
  client: ['/order-history', '/profile', '/suivre'],
  pro: ['/missions', '/compte', '/gains'],
} as const;

export function seatFor(role: UserRole, team?: Team): Seat | null {
  if (role === UserRole.SUPER_ADMIN) return 'ceo';
  if (role === UserRole.ADMIN) return 'operations';
  if (role === UserRole.SUPPORT) return 'support';
  return role === UserRole.STAFF && team && TEAMS.includes(team) ? team : null;
}
