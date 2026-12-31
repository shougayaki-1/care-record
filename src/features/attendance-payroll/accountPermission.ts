import { z } from 'zod';

export const payrollAccessLevel = z.enum(['none', 'read', 'manage']);
export type PayrollAccessLevel = z.infer<typeof payrollAccessLevel>;
export const payrollAccountPermission = z.object({
  membership_id: z.uuid(),
  user_id: z.uuid(),
  access_level: payrollAccessLevel,
  is_owner: z.boolean(),
  is_available: z.boolean(),
});
export type PayrollAccountPermission = z.infer<typeof payrollAccountPermission>;
