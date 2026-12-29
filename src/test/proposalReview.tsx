import type { ReactElement } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, type Mock } from 'vitest';

type Scenario = {
  renderProposal: () => ReactElement;
  read: Mock;
  write: Mock;
  workspace: { userId: string; currentOrg: { id: string } | null };
  original: object;
  changed: object;
  completed: object;
  action: RegExp;
  label: RegExp;
  prepare?: () => void;
  verifyLink?: () => void;
};

export function checkProposalReview({
  renderProposal, read, write, workspace, original, changed, completed, action, label, prepare, verifyLink,
}: Scenario) {
  async function submitProposal() {
    prepare?.();
    read.mockResolvedValue({ ok: true, data: original });
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(renderProposal()); });
    const button = await screen.findByRole('button', { name: action });
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    return view;
  }

  it('only reads after a lost reply, failed lookup and still pending review', async () => {
    write.mockRejectedValueOnce(new Error('lost'));
    await submitProposal();
    const lookup = await screen.findByRole('button', { name: '結果を確認' });
    expect(document.activeElement).toBe(lookup);
    expect(screen.queryByRole('button', { name: action })).toBeNull();
    read.mockRejectedValueOnce(new Error('offline'));
    await act(async () => fireEvent.click(lookup));
    expect(screen.getByText(/管理者/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '結果を確認' })));
    expect(screen.getByText(/未到達/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
    expect(read).toHaveBeenCalledTimes(3);
    read.mockResolvedValueOnce({ ok: true, data: completed });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '結果を確認' })));
    expect(screen.getByText(label)).toBeTruthy();
    verifyLink?.();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it.each(['expired', 'changed'])('blocks a proposal marked %s after a lost response', async status => {
    write.mockRejectedValueOnce(new Error('lost'));
    await submitProposal();
    read.mockResolvedValueOnce({ ok: true, data: status === 'expired'
      ? { ...original, status } : { ...original, proposal_id: 'different' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '結果を確認' })));
    expect(screen.getByText(status === 'expired' ? /期限が切れ/ : /一致しません/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('distinguishes an explicit rejection from an unknown outcome', async () => {
    write.mockResolvedValueOnce({ ok: false, error: { code: 'VALIDATION_ERROR', message: '入力を確認してください' } });
    await submitProposal();
    expect(screen.getByText('入力を確認してください')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '結果を確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
  });

  it.each(['user', 'org'])('drops late replies on %s change', async field => {
    let reject!: () => void;
    write.mockReturnValueOnce(new Promise((_, fail) => { reject = () => fail(new Error('late')); }));
    const view = await submitProposal();
    read.mockReturnValueOnce(new Promise(() => {}));
    if (field === 'user') workspace.userId = 'next';
    else workspace.currentOrg = { id: 'next' };
    await act(async () => view.rerender(renderProposal()));
    await act(async () => reject());
    expect(screen.queryByRole('button', { name: '結果を確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('does not unlock a pending proposal when the same page remounts', async () => {
    write.mockRejectedValueOnce(new Error('lost'));
    const view = await submitProposal();
    view.unmount();
    await act(async () => { render(renderProposal()); });
    expect(screen.getByRole('button', { name: '結果を確認' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('discards a changed target or version after a lost reply', async () => {
    write.mockRejectedValueOnce(new Error('lost'));
    await submitProposal();
    read.mockResolvedValueOnce({ ok: true, data: changed });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '結果を確認' })));
    expect(screen.getByText(/一致しません/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('opens an authorized proposal even when another office is selected', async () => {
    workspace.currentOrg = { id: 'other' };
    read.mockResolvedValueOnce({ ok: true, data: original });
    await act(async () => { render(renderProposal()); });
    expect(screen.getByRole('button', { name: action })).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  });

  it('shows an exit and no proposal when membership is missing', async () => {
    const selected = workspace.currentOrg;
    try {
      workspace.currentOrg = null;
      await act(async () => { render(renderProposal()); });
      expect(screen.getByText(/所属する事業所がない/)).toBeTruthy();
      expect(screen.getByRole('link', { name: '戻る' }).getAttribute('href')).toBe('/app');
      expect(read).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    } finally {
      workspace.currentOrg = selected;
    }
  });
}
