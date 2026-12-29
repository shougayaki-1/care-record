// First genuine setup-only stage. No broad Gate2 activation or executable CLI.
// Caller must supply the existing independently guarded disposable CI stack,
// owner-local psql closure and real app read/confirm actions with password
// held in the authenticated actor closure. No arbitrary caller-provided SQL.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { constants, mkdirSync, lstatSync, realpathSync, openSync, writeFileSync, fsyncSync, closeSync } from 'node:fs';
import { join } from 'node:path';

const uuid = value => { assert.match(value ?? '', /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/); return value; };
const q = value => `'${uuid(value)}'::uuid`;
const n = value => { assert.ok(Number.isSafeInteger(value) && value > 0); return value; };
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const opaque = value => { assert.deepEqual(Object.keys(value).sort(), ['id', 'sessionId']); return { id: uuid(value.id), sessionId: uuid(value.sessionId) }; };
const version = output => { assert.match(output, /^[1-9]\d*$/); return n(Number(output)); };

export async function runFirstSetupOnly({ organizationId, setupReg, setupRev, localOwnerSql, refreshActor, currentActor, readSetupDecision, confirmSetupDecision, journalDirectory }) {
  const org = uuid(organizationId);
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.match(process.env.CARE_RECORD_COHORT_PROJECT ?? '', /^care-record-v2-cohort-[a-f0-9]{12}$/);
  const workdir = realpathSync(process.cwd());
  assert.match(workdir, /^\/(?:private\/)?tmp\/care-record-v2-cohort-ci-[^/]+$/);
  assert.equal(journalDirectory, join(workdir, 'gate2-first'));
  assert.equal(realpathSync(workdir), workdir);
  const base = lstatSync(workdir); assert.ok(base.isDirectory() && base.uid === process.getuid() && (base.mode & 0o777) === 0o700);
  // Exclusive cohort dispatch directory; an earlier uncertain run cannot be
  // resumed with fresh IDs. Existing receipts remain untouched.
  mkdirSync(journalDirectory, { mode: 0o700 });
  const custody = lstatSync(journalDirectory);
  const verifyDir = () => {
    const b = lstatSync(workdir), live = lstatSync(journalDirectory);
    assert.ok(b.dev === base.dev && b.ino === base.ino && realpathSync(journalDirectory) === journalDirectory && live.isDirectory() && !live.isSymbolicLink() && live.uid === custody.uid && live.dev === custody.dev && live.ino === custody.ino && (live.mode & 0o777) === 0o700);
  };
  const write = (name, data) => {
    verifyDir();
    const fd = openSync(join(journalDirectory, name), constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    try { writeFileSync(fd, JSON.stringify(data)); fsyncSync(fd); } finally { closeSync(fd); }
    const dir = openSync(journalDirectory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try { verifyDir(); fsyncSync(dir); } finally { closeSync(dir); }
  };
  const parent = openSync(workdir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { fsyncSync(parent); } finally { closeSync(parent); }
  write('cohort.dispatch.json', { projectHash: sha(process.env.CARE_RECORD_COHORT_PROJECT), orgHash: sha(org), stage: 'first-setup-only', noReplay: true });
  let poisoned = false;
  async function once(name, descriptor, action) {
    assert.ok(!poisoned); write(`${name}.dispatch.json`, { operation: name, scopeHash: sha(descriptor) });
    try {
      const result = await action();
      write(`${name}.verified.json`, { operation: name, status: 'verified' });
      return result;
    } catch (error) {
      console.log('Gate2 scoped operation unverified: '+name+' class='+(error instanceof assert.AssertionError?'assertion':error?.name==='TimeoutError'?'timeout':'other'));
      poisoned = true;
      write(`${name}.unknown.json`, { operation: name, status: 'unknown-no-replay' });
      throw new Error('Gate2 HOLD: scoped operation outcome unverified; details withheld');
    }
  }
  // Every SQL statement is authored below from validated opaque UUIDs, safe
  // integer versions, and fixed strings. Caller closure rechecks the actual
  // CI Docker/network/project custody before dispatch; no user SQL/connection.
  const read = async statement => {
    assert.ok(!poisoned); verifyDir();
    return String(await localOwnerSql(`BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='3s'; ${statement}; COMMIT;`)).trim();
  };
  const mutate = async statement => {
    verifyDir();
    return String(await localOwnerSql(`BEGIN ISOLATION LEVEL READ COMMITTED; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='5s'; ${statement}; COMMIT;`)).trim();
  };
  const requireTrue = async statement => assert.equal(await read(statement), 't', 'native readback mismatch');
  let reg = opaque(setupReg), rev = opaque(setupRev);
  assert.notEqual(reg.id, rev.id); assert.notEqual(reg.sessionId, rev.sessionId);
  const sessionProof = actor => requireTrue(`SELECT count(*)=1 FROM auth.users u JOIN auth.sessions s ON s.user_id=u.id JOIN public.user_session_activity a ON a.user_id=u.id AND a.auth_session_id=s.id::text WHERE u.id=${q(actor.id)} AND s.id=${q(actor.sessionId)} AND u.email LIKE '%@example.invalid' AND u.deleted_at IS NULL AND a.revoked_at IS NULL AND a.absolute_expires_at>clock_timestamp()`);
  await sessionProof(reg); await sessionProof(rev);
  await requireTrue(`SELECT EXISTS(SELECT 1 FROM public.organizations WHERE id=${q(org)} AND deleted_at IS NULL) AND NOT EXISTS(SELECT 1 FROM private.attendance_v2_office_controls WHERE organization_id=${q(org)}) AND NOT EXISTS(SELECT 1 FROM private.attendance_v2_onboarding_operator_attestations WHERE organization_id=${q(org)} OR actor_id IN (${q(reg.id)},${q(rev.id)}))`);
  const regHuman = randomUUID(), revHuman = randomUUID();
  const clock = await read("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint");
  assert.match(clock, /^\d{13}$/); assert.ok(Math.abs(Number(clock)-Date.now())<60_000, 'natural DB/host clock mismatch');
  // Native DB clock generates expiry within existing 24h / 15m policies.
  async function provision(role, actor, human, reviewerHuman, purpose) {
    const evidence = randomUUID();
    assert.ok(purpose === 'register' || purpose === 'review');
    return once(`provision-${role}`, [org, actor.id, human, reviewerHuman, purpose, evidence], async () => {
      const v = version(await mutate(`SELECT private.provision_attendance_v2_onboarding_operator(${q(org)},${q(actor.id)},${q(human)},'setup-window','${purpose}',${q(evidence)},${q(reviewerHuman)},clock_timestamp()+interval '23 hours',NULL::bigint)`));
      await requireTrue(`SELECT count(*)=1 FROM private.attendance_v2_onboarding_operator_attestations a JOIN auth.users u ON u.id=a.actor_id WHERE a.organization_id=${q(org)} AND a.actor_id=${q(actor.id)} AND a.operator_identity_id=${q(human)} AND a.reviewed_by_identity_id=${q(reviewerHuman)} AND a.scope='setup-window' AND a.purpose='${purpose}' AND a.authority_basis_id=${q(evidence)} AND a.version=${v} AND a.expires_at>clock_timestamp() AND u.raw_app_meta_data->'attendance_v2_onboarding'=jsonb_build_object('version',a.version,'attestationId',a.attestation_id,'organizationId',a.organization_id,'scope',a.scope,'purpose',a.purpose)`);
      return v;
    });
  }
  const regV = await provision('register', reg, regHuman, revHuman, 'register');
  const revV = await provision('review', rev, revHuman, regHuman, 'review');
  // Re-login via actual GoTrue/app closure after source marker provisioning.
  // Fresh session IDs, not manually edited claims; password never enters here.
  async function refresh(role, before) {
    return once(`refresh-${role}`, [before.id, before.sessionId], async () => {
      const current = opaque(await refreshActor(role));
      assert.equal(current.id, before.id); assert.notEqual(current.sessionId, before.sessionId);
      await sessionProof(current); return current;
    });
  }
  reg = await refresh('setupReg', reg); rev = await refresh('setupRev', rev);
  assert.notEqual(reg.sessionId, rev.sessionId);
  const initBasis = randomUUID();
  const off = await once('initialize-off', [org, reg.id, rev.id, initBasis, regV, revV], async () => {
    const v = version(await mutate(`SELECT private.initialize_attendance_v2_setup_office_off(${q(org)},${q(reg.id)},${q(rev.id)},${q(initBasis)})`));
    await requireTrue(`SELECT count(*)=1 FROM private.attendance_v2_setup_off_initializations i JOIN private.attendance_v2_office_controls c USING(organization_id) JOIN private.attendance_v2_onboarding_operator_attestations a ON a.attestation_id=i.operator_attestation_id JOIN private.attendance_v2_onboarding_operator_attestations b ON b.attestation_id=i.reviewer_attestation_id JOIN public.audit_events e ON e.organization_id=i.organization_id AND e.request_id=i.independent_basis_id::text WHERE i.organization_id=${q(org)} AND i.independent_basis_id=${q(initBasis)} AND i.mode_version=${v} AND c.state_version=${v} AND c.mode='off' AND a.actor_id=${q(reg.id)} AND b.actor_id=${q(rev.id)} AND a.version=${regV} AND b.version=${revV} AND e.action_type='attendance_v2.setup-mode.initialize-off' AND e.outcome='success' AND e.details->>'modeVersion'='${v}'`);
    return v;
  });
  const basis = randomUUID();
  const decision = await once('record-start-offer', [org, off, reg.id, rev.id, basis], async () => {
    const ref = uuid(await mutate(`SELECT private.record_attendance_v2_setup_mode_decision(${q(org)},'start',${off},${q(reg.id)},${q(rev.id)},${q(basis)},clock_timestamp()+interval '14 minutes')`));
    await requireTrue(`SELECT count(*)=1 FROM private.attendance_v2_setup_mode_decisions d JOIN private.attendance_v2_office_controls c USING(organization_id) WHERE d.organization_id=${q(org)} AND d.decision_id=${q(ref)} AND d.action='start' AND d.expected_mode_version=${off} AND d.operator_actor_id=${q(reg.id)} AND d.reviewer_actor_id=${q(rev.id)} AND d.independent_basis_id=${q(basis)} AND d.expires_at>clock_timestamp() AND c.mode='off' AND c.state_version=${off}`);
    return ref;
  });
  const ref = { organizationId: org, decisionId: decision };
  assert.deepEqual(opaque(await currentActor('setupReg')), reg);
  assert.deepEqual(opaque(await currentActor('setupRev')), rev);
  const ready = await readSetupDecision('setupReg', ref);
  assert.equal(ready?.status, 'ready'); assert.equal(ready.review.decisionId, decision); assert.equal(ready.review.action, 'start'); assert.equal(ready.review.expectedModeVersion, off); assert.equal(ready.review.canReauthenticateWithPassword, true);
  const review = uuid(ready.review.reviewId);
  const denied = await readSetupDecision('setupRev', ref);
  assert.deepEqual(denied, { status: 'denied' }); // not an authorized applying actor
  console.log('Gate2 stage: owner-review-receipt');
  await requireTrue(`SELECT count(*)=1 FROM private.attendance_v2_setup_mode_decisions WHERE organization_id=${q(org)} AND decision_id=${q(decision)} AND review_id=${q(review)} AND expires_at>clock_timestamp()`);
  console.log('Gate2 stage: owner-pre-grant-absence');
  const grantScope = `user_id=${q(reg.id)} AND auth_session_id='${reg.sessionId}' AND purpose='attendance_v2_setup_mode_decision' AND attendance_v2_organization_id=${q(org)} AND attendance_v2_decision_id=${q(decision)} AND attendance_v2_review_id=${q(review)} AND attendance_v2_mode_version IS NULL`;
  await requireTrue(`SELECT NOT EXISTS(SELECT 1 FROM public.reauth_grants WHERE ${grantScope})`);
  console.log('Gate2 stage: owner-pre-dispatch-verified');
  const changed = await once('actual-app-confirm-start', [org, decision, review, reg.id, reg.sessionId, off], async () => {
    // Calls actual confirmAttendanceV2SetupModeDecision. The app owns the
    // password check, internally issues/consumes one proof and native apply.
    console.log('Gate2 stage: owner-confirm-dispatch-reserved');
    const result = await confirmSetupDecision('setupReg', { ...ref, reviewId: review });
    // Browser form exposes the exact 'started' outcome, not the internal
    // service response or a token. Derive version from independent native
    // readback; never manufacture an action response from a visible label.
    assert.deepEqual(result, { status: 'started' });
    console.log('Gate2 stage: owner-mode-readback');
    const next = version(await read(`SELECT state_version FROM private.attendance_v2_office_controls WHERE organization_id=${q(org)} AND mode='setup-only'`));
    assert.notEqual(next, off);
    console.log('Gate2 stage: owner-grant-readback');
    await requireTrue(`SELECT count(*)=1 AND bool_and(used_at IS NOT NULL) FROM public.reauth_grants WHERE ${grantScope}`);
    console.log('Gate2 stage: owner-audit-readback');
    await requireTrue(`SELECT count(*)=1 FROM private.attendance_v2_office_controls c JOIN public.audit_events a ON a.organization_id=c.organization_id WHERE c.organization_id=${q(org)} AND c.mode='setup-only' AND c.state_version=${next} AND a.action_type='attendance_v2.setup-mode.start' AND a.actor_id=${q(reg.id)} AND a.session_id='${reg.sessionId}' AND a.request_id='${decision}' AND a.outcome='success' AND a.details->>'previousModeVersion'='${off}' AND a.details->>'modeVersion'='${next}'`);
    console.log('Gate2 stage: owner-actor-session-readback');
    assert.deepEqual(opaque(await currentActor('setupReg')), reg);
    await sessionProof(reg);
    return next;
  });
  write('cohort.verified.json', { stage: 'setup-only', offVersion: off, setupVersion: changed, independentAttestations: 2, actualPasswordProofConsumed: true, independentApplyingActorDenied: true, formal: false });
  return { organizationId: org, setupModeVersion: changed, stage: 'setup-only', formal: false };
}
