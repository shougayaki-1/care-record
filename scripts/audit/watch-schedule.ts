const usage = [
  'Usage: npm run audit:watch-schedule [-- --help]',
  'Without arguments, runs the existing configured schedule monitor.',
  'Help is local only and is not a verification result.',
].join('\n');

const args = process.argv.slice(2);
if (args.length === 0) {
  // Only the original, argument-free invocation can load the operational worker.
  void import('@/utils/auditVerification/scheduleWatchWorker')
    .then(({ runScheduleWatchCommand }) => runScheduleWatchCommand())
    .then(exitCode => { process.exitCode = exitCode; })
    .catch(() => {
      // This boundary also covers failures before the worker can classify them.
      console.error('audit_schedule_unavailable');
      process.exitCode = 1;
    });
} else if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
  console.log(usage);
} else {
  console.error(`audit_schedule_invalid_arguments\n${usage}`);
  process.exitCode = 2;
}
