import type { RecordAutosaveValues } from './useRecordAutosave';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isId = (value: unknown) => isString(value) && value.trim().length > 0;
const isNames = (value: unknown) => Array.isArray(value) && value.every(isString);
const isMethod = (value: unknown) =>
  value === 'car' || value === 'public_transport' || value === 'other' || value === 'none';

function isStaff(value: unknown) {
  return isObject(value) && isId(value.staff_id) && (value.staff_role_id === null || isId(value.staff_role_id));
}

// loadExistingRecord keeps report_values in answers, including the persisted
// expense rows. These differ from the editable travelExpenses map below.
function isExpenseRow(value: unknown) {
  return isObject(value) && isId(value.staff_id) && isMethod(value.method)
    && (!('staff_name' in value) || isString(value.staff_name))
    && (value.amount_yen === null || Number.isSafeInteger(value.amount_yen));
}

function isAnswers(value: unknown) {
  return isObject(value) && Object.entries(value).every(([key, answer]) => {
    if (key === 'travel_expenses') return Array.isArray(answer) && answer.every(isExpenseRow);
    if (key === '_helpers') return isNames(answer);
    return isString(answer) || typeof answer === 'boolean' || Number.isFinite(answer) || isNames(answer);
  });
}

const fields = {
  answers: isAnswers,
  hasAiDraftSource: (value) => typeof value === 'boolean',
  aiFilledFields: isNames,
  selectedHelpers: isNames,
  unresolvedHelperNames: isNames,
  actualStaffs: (value) => Array.isArray(value) && value.every(isStaff),
  actualServiceTypeId: isString,
  startDateTime: isString,
  endDateTime: isString,
  serviceTime: isString,
  travelTime: isString,
  travelExpenses: (value) => isObject(value) && Object.entries(value).every(([staff, row]) =>
    isId(staff) && isObject(row) && isMethod(row.method) && isString(row.amountYen)),
} satisfies Record<keyof RecordAutosaveValues, (value: unknown) => boolean>;

/** Accept partial legacy drafts and unfinished input without changing any restored values. */
export function isRecordAutosavePayload(value: unknown): value is Partial<RecordAutosaveValues> & { shiftTarget?: string } {
  if (!isObject(value) || ('shiftTarget' in value && !isId(value.shiftTarget))) return false;
  let hasInput = false;
  for (const [field, valid] of Object.entries(fields)) {
    if (!(field in value)) continue;
    if (!valid(value[field])) return false;
    if (field !== 'hasAiDraftSource' && field !== 'aiFilledFields') hasInput = true;
  }
  return hasInput;
}

/** Historical report values sometimes supplied hours as numbers, including zero. */
export function readRecordAutosavePayload(value: unknown) {
  if (!isObject(value)) return null;
  const input = { ...value };
  for (const key of ['serviceTime', 'travelTime']) {
    if (Number.isFinite(input[key])) input[key] = String(input[key]);
  }
  return isRecordAutosavePayload(input) ? input : null;
}
