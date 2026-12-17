// A recent completed collection is evidence that the collector executed, not
// proof of source coverage, log-ingestion health, or actual alert delivery.
const windowMs = 20 * 60_000;
const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const collectionStep = 'Collect counts and deliver pending alerts';

function timestamp(value) {
  if (typeof value !== 'string' || !isoTimestamp.test(value)) return NaN;
  // Date.parse can roll a nonexistent calendar date into the next month.
  // Validate the written wall-clock fields first, independently of the offset.
  const written = value.slice(0, 19);
  const calendar = Date.parse(`${written}Z`);
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString().slice(0, 19) !== written) return NaN;
  return Date.parse(value);
}

export function isRecentCompletedMonitorRun(run, now) {
  if (!Number.isFinite(now) || !Number.isSafeInteger(run?.id) || run.id < 1
    || run.head_branch !== 'main' || run.status !== 'completed'
    || !['workflow_dispatch', 'schedule'].includes(run.event)) return false;
  const created = timestamp(run.created_at);
  return created >= now - windowMs && created <= now;
}

export function hasRecentCollection(run, jobs, environment, now) {
  if (!['production', 'staging'].includes(environment) || !Array.isArray(jobs)
    || !isRecentCompletedMonitorRun(run, now)) return false;
  const created = timestamp(run.created_at);
  return jobs.some(job => {
    if (job?.name !== `monitor (${environment})` || job.run_id !== run.id
      || job.status !== 'completed' || job.conclusion !== 'success' || !Array.isArray(job.steps)) return false;
    const start = timestamp(job.started_at);
    const completed = timestamp(job.completed_at);
    if (!(created <= start && start <= completed && completed <= now)) return false;
    // Status and chronology are both needed: a job name or conclusion alone
    // does not establish that this collection step executed for this run.
    return job.steps.some(step => {
      if (step?.name !== collectionStep || step.status !== 'completed' || step.conclusion !== 'success') return false;
      const stepStart = timestamp(step.started_at);
      const stepEnd = timestamp(step.completed_at);
      return start <= stepStart && stepStart <= stepEnd && stepEnd <= completed;
    });
  });
}
