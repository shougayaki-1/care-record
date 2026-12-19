import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudLogFilters } from './organization';

const mocks = vi.hoisted(() => ({
    assertOrgPermission: vi.fn(),
    getClient: vi.fn(),
    list: vi.fn(),
    logError: vi.fn(),
}));
vi.mock('@/utils/supabase/auth', () => ({ assertOrgPermission: mocks.assertOrgPermission }));
vi.mock('@/utils/supabase/audit', () => ({}));
vi.mock('@/utils/googleTokenCrypto', () => ({}));
vi.mock('@/utils/googleCalendar', () => ({}));
vi.mock('@/utils/supabase/reauth', () => ({}));
vi.mock('@/lib/googleApis', () => ({
    google: {
        auth: { getClient: mocks.getClient },
        logging: () => ({ entries: { list: mocks.list } }),
    },
}));
vi.mock('@/utils/log', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/utils/log')>(),
    logError: mocks.logError,
}));

import { listCloudLogEntries } from './organization';
import { ExpectedActionError } from '@/utils/errors';

const org = '85000000-0000-4000-8000-00000000000a';
const unrelatedOrg = '85000000-0000-4000-8000-00000000000b';
const timestamp = '2026-12-17T08:17:03.123456789Z';

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('GCP_PROJECT_ID', 'synthetic-log-project');
    vi.stubEnv('GOOGLE_CLOUD_PROJECT', '');
    mocks.assertOrgPermission.mockResolvedValue({ isOwner: true });
    mocks.getClient.mockResolvedValue({});
    mocks.list.mockResolvedValue({ data: {} });
});
afterEach(() => vi.unstubAllEnvs());

describe('listCloudLogEntries', () => {
    it('authorizes the canonical organization, then requests only scoped metadata', async () => {
        const result = await listCloudLogEntries(org.toUpperCase(), {
            from: '2026-12-17T00:00:00+09:00',
            to: '2026-12-17T23:59:59+09:00',
            severity: 'WARNING',
            limit: 40,
        });
        expect(result).toEqual({ ok: true, data: [] });
        expect(mocks.assertOrgPermission).toHaveBeenCalledExactlyOnceWith(org, 'auditLogs');
        expect(mocks.assertOrgPermission.mock.invocationCallOrder[0]).toBeLessThan(mocks.getClient.mock.invocationCallOrder[0]);
        expect(mocks.list).toHaveBeenCalledExactlyOnceWith({
            fields: 'entries(timestamp,severity,labels)',
            requestBody: {
                resourceNames: ['projects/synthetic-log-project'],
                filter: [
                    `labels.organization_id="${org}"`,
                    'timestamp >= "2026-12-17T00:00:00+09:00"',
                    'timestamp <= "2026-12-17T23:59:59+09:00"',
                    'severity >= WARNING',
                ].join(' AND '),
                orderBy: 'timestamp desc',
                pageSize: 40,
            },
        });
    });

    it('returns just the allowed metadata for rows with the exact organization', async () => {
        mocks.list.mockResolvedValueOnce({ data: { entries: [
            {
                timestamp,
                severity: 'ERROR',
                labels: { organization_id: org, user_id: 'synthetic-staff' },
                logName: 'synthetic-log-name',
                textPayload: 'synthetic-text-payload',
                jsonPayload: { example: 'synthetic-json-payload' },
                protoPayload: { example: 'synthetic-proto-payload' },
            },
            { timestamp, severity: 'INFO', labels: { organization_id: unrelatedOrg } },
            { timestamp, severity: 'INFO' },
            { timestamp, severity: 'INFO', labels: { organization_id: null } },
            { timestamp: 'not-a-timestamp', severity: 'INFO', labels: { organization_id: org } },
            { timestamp, severity: 'UNKNOWN', labels: { organization_id: org } },
            { timestamp, labels: { organization_id: org } },
            null,
        ] } });
        await expect(listCloudLogEntries(org)).resolves.toEqual({
            ok: true,
            data: [{ timestamp, severity: 'ERROR' }, { timestamp, severity: 'DEFAULT' }],
        });
    });

    it('preserves the default page size and honors the explicit limit on projected rows', async () => {
        await listCloudLogEntries(org);
        expect(mocks.list.mock.calls[0]?.[0].requestBody.pageSize).toBe(100);
        mocks.list.mockResolvedValueOnce({ data: { entries: [
            { timestamp, labels: { organization_id: unrelatedOrg } },
            { timestamp, labels: { organization_id: org }, severity: 'WARNING' },
            { timestamp, labels: { organization_id: org }, severity: 'INFO' },
        ] } });
        await expect(listCloudLogEntries(org, { limit: 1 })).resolves.toEqual({
            ok: true, data: [{ timestamp, severity: 'WARNING' }],
        });
    });

    it('does not call the provider when organization authorization fails', async () => {
        mocks.assertOrgPermission.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', '権限なし'));
        const result = await listCloudLogEntries(org);
        expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
        expect(mocks.getClient).not.toHaveBeenCalled();
        expect(mocks.list).not.toHaveBeenCalled();
    });

    it.each([
        { limit: 1.5 },
        { limit: 201 },
        { limit: null },
        { severity: 'LOW' },
        { from: '2026-02-30T00:00:00Z' },
        { to: '2026-12-17' },
        { from: '2026-12-18T00:00:00Z', to: '2026-12-17T00:00:00Z' },
        { offset: 1 },
        null,
    ])('rejects malformed filters before obtaining provider access (%j)', async (filters) => {
        const result = await listCloudLogEntries(org, filters as CloudLogFilters);
        expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
        expect(mocks.getClient).not.toHaveBeenCalled();
        expect(mocks.list).not.toHaveBeenCalled();
    });

    it('rejects a non-UUID organization and does not obtain provider access', async () => {
        const result = await listCloudLogEntries('synthetic-organization-name');
        expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
        expect(mocks.assertOrgPermission).not.toHaveBeenCalled();
        expect(mocks.getClient).not.toHaveBeenCalled();
    });

    it('does not put the external request error into action diagnostics or response', async () => {
        mocks.list.mockRejectedValueOnce(new Error('synthetic-private-provider-message'));
        const result = await listCloudLogEntries(org);
        expect(result).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
        expect(mocks.logError).toHaveBeenCalledTimes(1);
        expect(JSON.stringify({ result, log: mocks.logError.mock.calls })).not.toContain('synthetic-private-provider-message');
    });
});
