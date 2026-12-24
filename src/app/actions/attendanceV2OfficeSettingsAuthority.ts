'use server';

import { checkOfficeGrant, confirmOfficeGrant, inspectOfficeGrant, proposeOfficeGrant } from '@/features/attendance-v2/office-settings-authority/manageOfficeGrant';

export async function prepareAttendanceV2OfficeSettingsGrant(input: unknown) {
  return proposeOfficeGrant(input);
}

export async function readAttendanceV2OfficeSettingsGrant(input: unknown) {
  return inspectOfficeGrant(input);
}

export async function confirmAttendanceV2OfficeSettingsGrantReview(input: unknown) {
  return confirmOfficeGrant(input, 'review');
}

export async function applyAttendanceV2OfficeSettingsGrant(input: unknown) {
  return confirmOfficeGrant(input, 'apply');
}

export async function checkAttendanceV2OfficeSettingsAuthority(input: unknown) {
  return checkOfficeGrant(input);
}
