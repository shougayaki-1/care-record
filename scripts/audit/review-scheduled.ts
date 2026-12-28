const usage = [
  'Usage: npm run audit:review-scheduled < approved-signed-packet.json',
  'Disabled by default. Only a separately provisioned read-only review host may invoke this command.',
  'No schedule activation, credential provisioning, snapshot creation or receipt write.',
].join('\n');
const args = process.argv.slice(2);
if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
  console.log(usage);
} else if (args.length > 0) {
  console.error('audit_scheduled_review_invalid_arguments');
  process.exitCode = 2;
} else {
  void import('@/utils/auditVerification/protectedScheduledReview').then(async ({
    protectedScheduledReviewEnabled, readProtectedReviewPacket, runProtectedScheduledReview,
  }) => {
    if (!protectedScheduledReviewEnabled(process.env)) {
      console.error('audit_scheduled_review_not_configured');
      process.exitCode = 1;
      return;
    }
    const inputDeadline = AbortSignal.timeout(10_000);
    const stop = () => process.stdin.destroy();
    inputDeadline.addEventListener('abort', stop, { once: true });
    let packet: Buffer;
    try { packet = await readProtectedReviewPacket(process.stdin, inputDeadline); }
    finally { inputDeadline.removeEventListener('abort', stop); }
    const result = await runProtectedScheduledReview(packet);
    // Only fixed status; packet, credential and audit bytes never enter logs.
    console.log(`audit_scheduled_review_${result.status}`);
    process.exitCode = result.status === 'verified_current_receipt' ? 0 : 1;
  }).catch(() => {
    console.error('audit_scheduled_review_unavailable');
    process.exitCode = 1;
  });
}

export {};
