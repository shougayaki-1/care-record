// Legacy comparison fixture entry point. Audit/test consumers keep the same shape.
export {
  compareDutyBoundaries as compareSyntheticDutyBoundaries,
  type DutyPart as SyntheticDutyPart,
} from '../../src/features/attendance-v2/comparison-service/kernels/compareDutyBoundaries';
