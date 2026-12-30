// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ManualGuidePortal } from './ManualGuidePortal';
import { getGuide, manualHref, searchManual } from '@/lib/manual/catalog';
import { getReadOnlyDrillStep } from '@/lib/manual/readOnlyDrills';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function practiceAt(id: string) {
  const view = render(<ManualGuidePortal hidden={false} hash={`#${id}/1`} />);
  expect(screen.queryByRole('region', { name: '読み取りの練習' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
  const scene = () => within(screen.getByRole('region', { name: '読み取りの練習' }));
  function next(step: number) {
    const hash = `#${id}/${step}`;
    expect(scene().getByRole('link', { name: '次の練習' }).getAttribute('href')).toBe(hash);
    view.rerender(<ManualGuidePortal hidden={false} hash={hash} />);
    expect(scene().getByRole('status').textContent).toBe('');
  }
  return { scene, next };
}

it('休日暦: 実際に絞り込み、原日と変更先を読み分ける（組み合わせは推定しない）', () => {
  const { scene, next } = practiceAt('holiday');
  fireEvent.click(scene().getByRole('button', { name: '個人の休日暦を開く' }));
  expect(scene().getAllByRole('listitem')).toHaveLength(3);
  next(2);
  fireEvent.click(scene().getByRole('button', { name: '全日（3日）' }));
  expect(scene().queryByRole('link', { name: '次の練習' })).toBeNull();
  fireEvent.click(scene().getByRole('button', { name: '振替・代休（2日）' }));
  expect(scene().getAllByRole('listitem').map(item => item.textContent)).toEqual(['12月18日　事前振替（原日）', '12月21日　事前振替（変更先）']);
  fireEvent.click(scene().getByRole('button', { name: '全日（3日）' }));
  expect(scene().getAllByRole('listitem')).toHaveLength(3);
  expect(scene().queryByRole('link', { name: '次の練習' })).toBeNull();
  fireEvent.click(scene().getByRole('button', { name: '振替・代休（2日）' }));
  next(3);
  fireEvent.click(scene().getByRole('button', { name: '12月18日' }));
  expect(scene().getByRole('status').textContent).toContain('「原日」');
  fireEvent.click(scene().getByRole('button', { name: '12月21日' }));
  expect(scene().getByRole('status').textContent).toContain('対になっていることを示す表示ではありません');
  expect(scene().queryByRole('link', { name: '次の練習' })).toBeNull();
});

it('勤務予定: 変更日の詳細と予定時間の差を識別し、終了時は練習状態を破棄', () => {
  const { scene, next } = practiceAt('plan');
  fireEvent.click(scene().getByRole('button', { name: '確定済み勤務予定を開く' }));
  expect(scene().getByText('最初の確定版から変更のある日（1日）')).toBeTruthy();
  next(2);
  fireEvent.click(scene().getByRole('button', { name: '18日・時間帯を変更' }));
  expect(scene().getAllByRole('listitem').map(item => item.textContent)).toContain('追加された時間帯：17:00〜18:00');
  next(3);
  fireEvent.click(scene().getByRole('button', { name: '17:00〜18:00' }));
  expect(scene().getByRole('status').textContent).toContain('追加分');
  fireEvent.click(scene().getByRole('button', { name: '08:00〜09:00' }));
  expect(scene().getByRole('status').textContent).toContain('08:00〜09:00が予定から外れ');
  expect(scene().getByRole('link', { name: '最初から' }).getAttribute('href')).toBe('#plan/1');
  fireEvent.click(screen.getByRole('button', { name: '練習を終了' }));
  fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
  expect(scene().getByRole('status').textContent).toBe('');
});

it.each([
  ['actual', '承認待ちの提出時間', 2, '確認済み実働を開く', '12月9日', '8時間', '6時間', '小計は6時間'],
  ['leave', '申請対応期限', 3, '休暇申請の確認', '差戻し・要対応', '12月18日', '12月10日', '申請対応期限です'],
  ['closure', '再締めを待っています', 3, '前の月', '月締めの状態を開く', '前回の締めが今も有効', '再締め待ち', '解除されています'],
  ['history-day', 'その日の記録件数', 3, '12月9日', '9日', '1件', '2件', '一覧の2行'],
] as const)('%s: 検索着地・3手順の読解・誤答後の選び直しを確認', (id, query, stepId, first, second, wrong, correct, feedback) => {
  const hit = searchManual(query)[0];
  expect([hit.guide.id, hit.stepId]).toEqual([id, stepId]);
  const { scene, next } = practiceAt(id);
  const choose = (name: string) => fireEvent.click(scene().getByRole('button', { name }));
  choose(first);
  next(2);
  choose(second);
  next(3);
  choose(wrong);
  expect(scene().getByRole('status').textContent).not.toContain(feedback);
  expect(scene().getByRole('status').textContent).not.toBe('');
  choose(correct);
  expect(scene().getByRole('status').textContent).toContain(feedback);
  expect(scene().queryByRole('link', { name: '次の練習' })).toBeNull();
  expect(scene().getByRole('link', { name: '最初から' }).getAttribute('href')).toBe(`#${id}/1`);
});

it('18手順は固定hashで直接練習でき、表示と選択は業務リンク・フォーム・通信・永続化を使わない', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
  const save = vi.spyOn(Storage.prototype, 'setItem');
  for (const id of ['holiday', 'plan', 'actual', 'leave', 'closure', 'history-day']) {
    const guide = getGuide(id);
    expect(guide?.steps.map(s => s.id)).toEqual([1,2,3]);
    for (const step of guide!.steps) {
      expect(manualHref(id, step.id)).toBe(`/manual#${id}/${step.id}`);
      expect(getReadOnlyDrillStep(id, step.id)?.choices.some(c => c.complete)).toBe(true);
      const view = render(<ManualGuidePortal hidden={false} hash={`#${id}/${step.id}`} />);
      fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
      const region = screen.getByRole('region', { name: '読み取りの練習' });
      for (const btn of within(region).getAllByRole('button')) {
        fireEvent.click(btn);
        for (const link of within(region).getAllByRole('link')) expect(link.getAttribute('href')).toMatch(new RegExp(`^#${id}/[1-3]$`));
      }
      expect(region.querySelector('form,input,textarea')).toBeNull();
      view.unmount();
    }
  }
  expect(fetch).not.toHaveBeenCalled(); expect(xhr).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled();
  expect(searchManual('変更先')[0].guide.id).toBe('holiday');
  expect(searchManual('予定から外れた時間帯')[0].stepId).toBe(3);
});
