import { runScheduleWatchCommand } from '@/utils/auditVerification/scheduleWatchWorker';

runScheduleWatchCommand().then(exitCode => { process.exitCode = exitCode; });
