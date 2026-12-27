# Independent historical correction and narrow reseal (review follow-up)

The original single-day reseal and the independent initial review have separate evidence. See [the authenticated workflow](attendance-v2-authenticated-workflow-evidence.md) for the additional positive and negative cases.

- A historically valid, immutable manual submit with an exact immutable first human decision remains evidence after expiry or revocation of the initial-submit operation. An initially unreviewed receipt retains the original current initial grant, issuer and binding checks; revocation/expiry before or during the first decision does not permit initial review. The original grant/issuer/binding are explicitly rechecked at the decision timestamp and after the insert/audit/readback; a failed final check rolls back both rows in the original exception boundary. Existing completed correction/readback is not rechecked against current initial authorization. The original independently reviewed grant, issuer, binding, exact recorded scope and submission instant are checked; the current identity/assignment/employment, same office, manual source selection, setting revisions and dedicated current read/correction/review grants still gate every use. Current equivalent worker bindings must match exact organization/employer/office/worker/group/assignment/employment/payroll lineage; never match a name or V1 role. The first-submission writer remains unchanged. The current binding chosen for a reviewer must be common to both detail and approval. An equivalent replacement reviewer binding remains allowed for an exactly reviewed historic receipt whose original binding is no longer current. The additive #430 path also permits a different, independently admitted #330 worker binding while both bindings are current, only for the exact canonical worker, original immutable submit evidence and actual work-day scope. An unreviewed receipt still requires its original live grant/issuer. An already decided receipt can use this new branch only if its immutable decision records both dedicated independent other-person grants on that same #330 binding. Both current reviewer grants, session, policy, canonical source and identity checks still apply; the first-decision writer continues to require original live authority before and after the decision/audit. Canonical current grants must have been validly issued; this does not mint any replacement grant or new post-retirement identity.
- The dedicated correction date selector does not depend on first-entry submission permission. Its admission RPC returns only a boolean, never a staff/date/case list. The date-specific route continues to require the actual exact correction receipt. A denied initial submission route may return a link only after independent correction readback, not a new submission control.
- The current ordinary reseal supports one reviewed changed worked day. While that month is expressly reopened, prevent new submissions or approvals which would invalidate the pinned correction before reseal. The lock/hold is scoped to the same organization, employer, office, canonical worker, mode and reopened month; other months/workers continue. A pre-existing pending correction can be withdrawn. This does not make multiple changed days automatically resealable, and a later separate multi-day review/recovery procedure remains required. No prior seal is overwritten.
- A browser-authenticated newly prepared reseal confirmation ticket records the actual actor/session and prior case/reopen reference in a separate success audit event. Existing historical custody intake remains append-only. Reusing an existing confirmation ticket does not create a duplicate new-create audit event.
- Before any production or merge readiness claim, test actual new permissions and receipt behavior: old initial permission revoked while a separately valid correction grant and reviewer pair remain, contrasted with a genuine independently submitted but not initially reviewed receipt whose initial grant has expired or been revoked (held); before revocation both original live sources must read successfully; expired original binding with a separately legitimate equivalent current binding (if a real such grant can be issued); unauthorized/mismatched subject scope denied; while reopened, new submit and approval blocked but different month/worker unaffected, then original pinned reseal succeeds. Verify new audit principal/session on that created confirmation ticket and no duplicate on reuse. Empty DB TAP is a boundary check only, not that positive native/browser proof. Native schema authoritative RPC type generation required; no production/flag changes authorized.

## Independent initial authority and resealing

Migration 520 connects the 430 independent initial review to the 411 manual
reopen path. The first-submit grant and the independent worker binding may be
different. The original reviewer must have used both dedicated grants on the
specific worker binding held by the closing case. The correction must be the
next submitted and independently approved revision of the sealed day, with
the same subject, employment, assignment and setting versions. Each event
must match the recorded actor and the authority in effect at that instant.
The current manifest, actor, close head, scope, mode, reauthentication and
write-time checks still apply. A missing decision, a skipped approval or
multiple changed days cannot take this path.

Use `scripts/testing/attendance-v2-520-independent-reseal-regression.psql`
with `-v close_case=...` after reapproval and before another change. It checks
one genuine pair of manifests and altered copies in a rolled-back transaction.
The original matching-binding and visit branches are unchanged.

Migration 570 checks the first submission binding and its independent
review binding at the recorded first decision. The independent binding
must still be current when reopening. Natural expiry of the first binding
alone does not revoke a completed decision or confer any new authority.
After resealing, use `scripts/testing/attendance-v2-570-reseal-expiry-regression.psql`
with the original `close_case` on a synthetic month where the submission
binding ends before its independent worker binding.

Migration 620 also handles a new submission after withdrawals or remands.
The original seal and the next approval must describe the same day. Walk
the recorded links from that approval to the first earlier approval or the
initial decision. Every intervening draft needs its own withdrawal by the
worker or remand by an independent reviewer. Check the original intervals,
order, policy and dedicated protected grants at each operation. A withdrawn
or returned value never contributes seconds. Keep a pending draft, missing
link, changed binding or intervening approval on hold.

Migration 635 aligns the last effective approval with the approved-day
reader after the worker withdraws a further draft. Before using that
approval, verify every newer submit/withdraw pair from the ledger tip,
including its original cutoff, grants, policy, links and intervals.
An outstanding draft or further remand still prevents this path.

Repeat the 520 regression on both a direct correction and the sequence
submit, withdraw, submit, remand, submit, approve. On the second sequence
the script also checks the cutoff just before approval, a different binding,
the returned draft, and attempts to substitute the intermediate decision for
either actual approval. For a second correction, try two further
submit/withdraw pairs after approval and before reopening. The request
stays held while pending. After withdrawal, the regression also verifies
the final withdrawal cutoff and rejects the withdrawn intervals as the
approved source. Run before the next correction on that day.

## Protected native prior/current regression

Use the existing isolated native QA coordinator, not a shared DB. The two distinct
original receipt revisions must be created by actual initial-submit sessions and
genuine protected grants, with one approved/remanded by the independent reviewer
and the other still unreviewed. Verify both privately read correctly before
changing only the genuine initial-submit grants via existing protected revoke
(or natural expiry); retain current identity, source, office setting, and
independent reviewer/correction grants. Run
`scripts/testing/attendance-v2-262-reviewed-origin-regression.psql` against the
same isolated DB with `-v reviewed_revision=...`, `-v pending_revision=...`,
and `-v fixture_org=...` after revocation. It verifies the exact original
issuance historical proof, baseline contrast and current grant loss, with no
grant/receipt writes. Then independently exercise both public role paths and
confirm the unreviewed initial review remains held while reviewed correction
allows the genuine separate correction actor. A structural/empty fixture test
does not substitute for this positive/negative proof.
