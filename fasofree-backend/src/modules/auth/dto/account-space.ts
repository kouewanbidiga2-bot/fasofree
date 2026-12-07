import { UserRole } from '../../users/entities/user-role.enum';

export const accountRoles = {
  client: [UserRole.CLIENT],
  courier: [UserRole.DRIVER, UserRole.COURIER],
  team: [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STAFF, UserRole.SUPPORT],
  merchant: [UserRole.BUSINESS_ADMIN],
  agency: [UserRole.AGENCY],
} satisfies Record<string, UserRole[]>;

export type AccountSpace = keyof typeof accountRoles;
export const accountSpaces = Object.keys(accountRoles);
