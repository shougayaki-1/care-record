# Independent historical correction and narrow reseal (review follow-up)

This follow-up preserves existing migration bytes and the real isolated single-day correction/reseal evidence. It does not claim the new paths were already exercised by that evidence.

- A historically valid, immutable manual submit with an exact immutable first human decision remains evidence after expiry or revocation of the initial-submit operation. An initially unreviewed receipt retains the original current initial grant, issuer and binding checks; revocation/expiry before or during the first decision does not permit initial review. The original grant/issuer/binding are explicitly rechecked at the decision timestamp and after the insert/audit/readback; a failed final check rolls back both rows in the original exception boundary. Existing completed correction/readback is not rechecked against current initial authorization. The original independently reviewed grant, issuer, binding, exact recorded scope and submission instant are checked; the current identity/assignment/employment, same office, manual source selection, setting revisions and dedicated current read/correction/review grants still gate every use. Current equivalent worker bindings must match exact organization/employer/office/worker/group/assignment/employment/payroll lineage; never match a name or V1 role. The first-submission writer remains unchanged. The current binding chosen for a reviewer must be common to both detail and approval. An equivalent replacement reviewer binding is allowed only for an exactly reviewed historic receipt whose original binding is no longer current; otherwise the original binding is required. Canonical current grants must have been validly issued; this does not mint any replacement grant or new post-retirement identity.
- The dedicated correction date selector does not depend on first-entry submission permission. Its admission RPC returns only a boolean, never a staff/date/case list. The date-specific route continues to require the actual exact correction receipt. A denied initial submission route may return a link only after independent correction readback, not a new submission control.
- The current ordinary reseal supports one reviewed changed worked day. While that month is expressly reopened, prevent new submissions or approvals which would invalidate the pinned correction before reseal. The lock/hold is scoped to the same organization, employer, office, canonical worker, mode and reopened month; other months/workers continue. A pre-existing pending correction can be withdrawn. This does not make multiple changed days automatically resealable, and a later separate multi-day review/recovery procedure remains required. No prior seal is overwritten.
- A browser-authenticated newly prepared reseal confirmation ticket records the actual actor/session and prior case/reopen reference in a separate success audit event. Existing historical custody intake remains append-only. Reusing an existing confirmation ticket does not create a duplicate new-create audit event.
- Before any production or merge readiness claim, test actual new permissions and receipt behavior: old initial permission revoked while a separately valid correction grant and reviewer pair remain, contrasted with a genuine independently submitted but not initially reviewed receipt whose initial grant has expired or been revoked (held); before revocation both original live sources must read successfully; expired original binding with a separately legitimate equivalent current binding (if a real such grant can be issued); unauthorized/mismatched subject scope denied; while reopened, new submit and approval blocked but different month/worker unaffected, then original pinned reseal succeeds. Verify new audit principal/session on that created confirmation ticket and no duplicate on reuse. Empty DB TAP is a boundary check only, not that positive native/browser proof. Native schema authoritative RPC type generation required; no production/flag changes authorized.

## Protected native prior/current regression (not run by this patch)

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
