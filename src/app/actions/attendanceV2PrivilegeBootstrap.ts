'use server';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { buildAttendanceV2PrivilegeBootstrapActions } from '@/features/attendance-v2/privileged-delegation/bootstrapActions';

const actions = buildAttendanceV2PrivilegeBootstrapActions('formal', isAttendanceV2RuntimePermitted);

export async function readAttendanceV2PrivilegeBootstrap(input: unknown) {
  return actions.read(input);
}

export async function registerAttendanceV2PrivilegeBootstrap(input: unknown) {
  return actions.register(input);
}

export async function readAttendanceV2PrivilegeBootstrapInbox(input: unknown) {
  return actions.readInbox(input);
}

export async function prepareAttendanceV2PrivilegeBootstrapFromIntake(input: unknown) {
  return actions.prepareFromIntake(input);
}

export async function confirmAttendanceV2PrivilegeBootstrapReviewFromIntake(input: unknown) {
  return actions.confirmReviewFromIntake(input);
}
