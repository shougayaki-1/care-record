'use server';

import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';
import { buildAttendanceV2PrivilegeBootstrapActions } from '@/features/attendance-v2/privileged-delegation/bootstrapActions';

const actions = buildAttendanceV2PrivilegeBootstrapActions('setup-only', isAttendanceV2SetupRuntimePermitted);

export async function readAttendanceV2PrivilegeBootstrapSetup(input: unknown) {
  return actions.read(input);
}

export async function registerAttendanceV2PrivilegeBootstrapSetup(input: unknown) {
  return actions.register(input);
}

export async function readAttendanceV2PrivilegeBootstrapSetupInbox(input: unknown) {
  return actions.readInbox(input);
}

export async function prepareAttendanceV2PrivilegeBootstrapSetupFromIntake(input: unknown) {
  return actions.prepareFromIntake(input);
}

export async function confirmAttendanceV2PrivilegeBootstrapSetupReviewFromIntake(input: unknown) {
  return actions.confirmReviewFromIntake(input);
}
