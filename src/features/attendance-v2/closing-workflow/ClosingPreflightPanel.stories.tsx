import type { Meta, StoryObj } from '@storybook/react';

import { ClosingPreflightPanel } from './ClosingPreflightPanel';
import { projectClosingPreflight } from './projectClosingPreflight';
import type { FinalizationEvidenceRow } from './finalizationPreflight';

const meta = {
  title: 'Attendance V2/Closing preflight',
  component: ClosingPreflightPanel,
} satisfies Meta<typeof ClosingPreflightPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const selection = { kind: 'attendance', month: '2026-12' } as const;
const ready: FinalizationEvidenceRow = {
  target: 'synthetic-one', kind: 'attendance', actionPermitted: true, operationState: 'formal_allowed', phase: 'open',
  candidateRevision: 'a', approvedRevision: 'a', ruleRevision: 'b', approvedRuleRevision: 'b',
  contextRevision: 'c', approvedContextRevision: 'c', dependencyRevision: 'd', dependencyState: 'current', stateEpoch: 'e',
};

export const Review: Story = {
  args: {
    view: projectClosingPreflight(selection, {
      selection, completeAuthorizedSelection: true,
      targets: [
        { label: 'サンプル職員 A', evidence: ready },
        { label: 'サンプル職員 B', evidence: { ...ready, target: 'synthetic-two', dependencyState: 'incomplete' } },
        { label: 'サンプル職員 C', evidence: { ...ready, target: 'synthetic-three', approvedRevision: null } },
      ],
    }),
  },
};

export const Unavailable: Story = { args: { view: projectClosingPreflight(selection, null) } };
