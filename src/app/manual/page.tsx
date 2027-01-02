'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { designTokens } from '@/theme';
import {
  Box,
  Divider,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Paper,
  Stack,
  Typography,
} from '@/components/ui/mui';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings';
import AnalyticsIcon from '@mui/icons-material/Analytics';
import ArticleIcon from '@mui/icons-material/Article';
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh';
import BackupIcon from '@mui/icons-material/Backup';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ChecklistIcon from '@mui/icons-material/Checklist';
import DescriptionIcon from '@mui/icons-material/Description';
import EditNoteIcon from '@mui/icons-material/EditNote';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import KeyIcon from '@mui/icons-material/Key';
import ListAltIcon from '@mui/icons-material/ListAlt';
import LoginIcon from '@mui/icons-material/Login';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import PeopleIcon from '@mui/icons-material/People';
import PersonIcon from '@mui/icons-material/Person';
import SecurityIcon from '@mui/icons-material/Security';
import SettingsIcon from '@mui/icons-material/Settings';
import WorkHistoryIcon from '@mui/icons-material/WorkHistory';
import { AppButton } from '@/components/ui';
import { ManualHelpPanel } from '@/components/manual/ManualHelpPanel';
import { publicManualHelpCatalog } from '@/components/manual/manualHelpPublicCatalog';
import { articleHash, articleIndexHash, manualArticles, type ManualId } from '@/lib/manual/articles';
import { ManualGuidePortal } from '@/components/manual/ManualGuidePortal';
import { manualHelpExampleHash } from '@/components/manual/ManualHelpPanelExample';
import { ManualDemo } from '@/components/manual/ManualDemos';
import { ManualCallout, ManualDefinitionList, ManualSection, ManualStep } from '@/components/manual/ManualPrimitives';
import FormSettingsManual from '@/components/manual/FormSettingsManual';
import IntegrationGuideManual from '@/components/manual/IntegrationGuideManual';
import RecordAndAiManual from '@/components/manual/RecordAndAiManual';
import RolesAndPermissionsManual from '@/components/manual/RolesAndPermissionsManual';
import ShiftGuideManual from '@/components/manual/ShiftGuideManual';
import StatisticsManual from '@/components/manual/StatisticsManual';

// Only public reading materials opt in. The panel uses fixed screen names, never record context.
const ordinaryArticleContexts: Partial<Record<ManualId, string>> = {
  common: 'layout.navigation',
  glossary: 'manual.index',
  shifts: 'shifts.my',
  record: 'history.list',
  'internal-work': 'internal-work.history',
  reports: 'reports.list',
};

const articleIcons: Record<ManualId, React.ReactNode> = {
  'proposal': <MenuBookIcon />,
  'start': <LoginIcon />,
  'common': <ChecklistIcon />,
  'permissions': <AdminPanelSettingsIcon />,
  'clients': <PeopleIcon />,
  'form-settings': <DescriptionIcon />,
  'record': <EditNoteIcon />,
  'ai-import': <AutoFixHighIcon />,
  'internal-work': <WorkHistoryIcon />,
  'shifts': <CalendarMonthIcon />,
  'reports': <ArticleIcon />,
  'statistics': <AnalyticsIcon />,
  'attendance': <WorkHistoryIcon />,
  'staff': <PersonIcon />,
  'accounts': <KeyIcon />,
  'settings': <SettingsIcon />,
  'logs-backup': <BackupIcon />,
  'security': <SecurityIcon />,
  'troubleshooting': <HelpOutlineIcon />,
  'glossary': <ListAltIcon />,
};
const manualItems = manualArticles.map(article => ({ ...article, icon: articleIcons[article.id] }));

function subscribeToManualHash(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}

export default function ManualPortalPage() {
  const hash = useSyncExternalStore(subscribeToManualHash, () => window.location.hash, () => '');
  const activeItem = manualItems.find(item => hash === articleHash(item.id));
  const showArticleIndex = hash === articleIndexHash;
  const articleContext = activeItem && ordinaryArticleContexts[activeItem.id];
  const articleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (activeItem || showArticleIndex) articleRef.current?.focus();
  }, [activeItem, showArticleIndex]);

  return (
    <Box sx={{ display: 'flex', minHeight: '100%', bgcolor: 'background.paper' }}>
      <Box
        component="nav"
        aria-label="資料の目次"
        sx={{
          width: { xs: 280, lg: 340 },
          flexShrink: 0,
          borderRight: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
          display: hash === manualHelpExampleHash || showArticleIndex ? 'none' : { xs: 'none', md: 'flex' },
          flexDirection: 'column',
          maxHeight: 'calc(100vh - 64px)',
          position: 'sticky',
          top: 0,
        }}
      >
        <Box sx={{ p: 2.5, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <MenuBookIcon color="primary" />
            <Box>
              <Typography variant="h6" color="text.primary" fontWeight={500}>資料の目次</Typography>
              <Typography variant="caption" color="text.secondary">CareRecord 活用・操作ガイド</Typography>
            </Box>
          </Stack>
        </Box>
        <AppButton href="#" intent="secondary" variant="text" sx={{ mx: 1, my: 0.75 }}>
          操作ガイドに戻る
        </AppButton>
        <List component="div" sx={{ overflowY: 'auto', py: 1 }} aria-label="既存資料の目次">
          {manualItems.map((item) => {
            const selected = item.id === activeItem?.id;
            return (
              <ListItemButton
                key={item.id}
                selected={selected}
                aria-current={selected ? "page" : undefined}
                component="a" href={articleHash(item.id)}
                sx={{ mx: 1, my: 0.25, borderRadius: designTokens.radius.capsule, alignItems: 'flex-start', minHeight: 48,
                  '&.Mui-selected, &.Mui-selected:hover': { bgcolor: 'action.selected', color: 'primary.dark' },
                  '&.Mui-focusVisible': { outlineOffset: -3 },
                  '@media (forced-colors: active)': { '&.Mui-selected': { border: '2px solid Highlight' } } }}
              >
                <ListItemIcon sx={{ minWidth: 36, color: selected ? 'primary.main' : 'text.secondary', pt: 0.25 }}>
                  {item.icon}
                </ListItemIcon>
                <ListItemText
                  primary={item.title}
                  secondary={item.subtitle}
                  primaryTypographyProps={{ fontWeight: selected ? 500 : 400, fontSize: '1rem' }}
                  secondaryTypographyProps={{ fontSize: '0.875rem' }}
                />
              </ListItemButton>
            );
          })}
        </List>
      </Box>

      <Box sx={{ flexGrow: 1, minWidth: 0, p: { xs: 2, md: 4 }, maxWidth: 1280, mx: 'auto' }}>
        <Stack spacing={2.5}>
          <ManualGuidePortal hash={hash} hidden={Boolean(activeItem) || showArticleIndex} />
          {showArticleIndex && (
            <Paper component="section" variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
              <AppButton href="#" intent="secondary" variant="text">ガイド検索に戻る</AppButton>
              <Typography component="h1" ref={articleRef} tabIndex={-1} variant="h5" sx={{ my: 1, scrollMarginTop: '5rem', fontSize: '1.125rem', fontWeight: 500 }}>
                資料の目次（全{manualItems.length}章）
              </Typography>
              <List component="ul" disablePadding aria-label="資料を選ぶ">
                {manualItems.map(item => (
                  <Box component="li" key={item.id}>
                    <ListItemButton component="a" href={articleHash(item.id)} sx={{ minHeight: 44, whiteSpace: 'normal' }}>
                      <ListItemText primary={item.title} secondary={item.subtitle} />
                    </ListItemButton>
                  </Box>
                ))}
              </List>
            </Paper>
          )}

          {activeItem && (
            <>
              <Stack direction="row" gap={1} flexWrap="wrap">
                <AppButton href="#" variant="text" intent="secondary">ガイド検索に戻る</AppButton>
                <AppButton href={articleIndexHash} variant="text" intent="secondary">資料の目次へ</AppButton>
              </Stack>
              <Paper variant="outlined" sx={{ p: { xs: 2.5, md: 4 }, borderRadius: designTokens.radius.card, bgcolor: 'background.paper' }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between">
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                      <Box sx={{ color: 'primary.main', display: 'flex' }}>{activeItem.icon}</Box>
                      <Typography variant="body2" color="text.secondary">{activeItem.audience}</Typography>
                    </Stack>
                    <Typography component="h1" ref={articleRef} tabIndex={-1} variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>
                      {activeItem.title}
                    </Typography>
                    <Typography color="text.secondary" sx={{ mt: 1 }}>
                      {activeItem.subtitle}
                    </Typography>
                  </Box>
                </Stack>
              </Paper>

              <Paper variant="outlined" sx={{ p: { xs: 2.5, md: 4 }, borderRadius: designTokens.radius.card, bgcolor: 'background.paper' }}>
                {articleContext ? (
                  <ManualHelpPanel key={activeItem.id} catalog={publicManualHelpCatalog} screenId={articleContext}>
                    <ManualContent id={activeItem.id} />
                  </ManualHelpPanel>
                ) : <ManualContent id={activeItem.id} />}
              </Paper>
            </>
          )}
        </Stack>
      </Box>
    </Box>
  );
}

function ManualContent({ id }: { id: ManualId }) {
  if (id === 'form-settings') return <FormSettingsContent />;
  if (id === 'shifts') return <ShiftContent />;
  if (id === 'proposal') return <ProposalContent />;
  if (id === 'clients') return <FeatureContent demo="clients" title="利用者管理" audience="管理者" related="記録フォーム設定、シフト管理、提供記録一覧" points={['利用者の新規登録・氏名編集・一覧から非表示／再表示・削除状態への変更を扱います。非表示と削除は別の操作です。', '担当スタッフが未設定の利用者は、記録作成や担当のみ権限の表示範囲に影響します。', '利用者名を選んで詳細設定を開き、記録フォーム、担当、基本情報を整備します。']} />;
  if (id === 'record' || id === 'ai-import') return <RecordAndAiContent />;
  if (id === 'internal-work') return <FeatureContent demo="internalWork" title="内勤記録" audience="スタッフ・管理者" related="統計・予実管理、職員・アカウント管理" points={['訪問以外の電話対応、記録整理、事務作業などを時間として残します。', '自分の内勤記録を作成し、権限がある管理者は全体の状況を確認します。', '統計や労務集計に反映されるため、業務内容と時間を具体的に入力します。']} />;
  if (id === 'reports') return <FeatureContent demo="reports" title="提供記録一覧・帳票" audience="管理者" related="記録作成、シフト管理、統計" points={['全件、未承認・差戻し、今月の記録などの切り口で確認します。', '内容確認後に承認、差戻し、PDF出力を行います。', 'シフト紐付けがある記録は予実確認や月次帳票で利用します。']} />;
  if (id === 'permissions' || id === 'accounts') return <RolesAndPermissionsContent />;
  if (id === 'logs-backup') return <FeatureContent demo="logs" title="ログ・バックアップ" audience="オーナー・管理者" related="セキュリティ、職員・アカウント管理" points={['操作ログを日時、操作者、対象、結果で確認します。', 'CSVエクスポートは監査や問い合わせ対応の証跡として利用します。', 'バックアップ閲覧は保全状況の確認を目的とし、復元は運用手順に従って実施します。']} />;
  if (id === 'start') return <StartContent />;
  if (id === 'common') return <CommonContent />;
  if (id === 'statistics') return <StatisticsContent />;
  if (id === 'attendance') return <AttendanceContent />;
  if (id === 'staff') return <TextOnlyContent title="職員・アカウント管理：職員" audience="管理者" related="勤怠管理、給与管理、利用者管理、シフト管理" points={['事業所管理の「職員・アカウント管理」を開き、「職員」から名簿と個人の詳細を確認します。', '職員名簿は、シフト担当、利用者担当、記録担当の候補として利用します。ログインするアカウントとは別概念であり、名簿登録だけではログインできません。', '職員を選び、基本情報、所属・在籍、勤務条件・休暇、雇用契約・給与条件、アカウント・権限のうち自身に許可された項目を確認します。', '「名簿から隠す」、正式な退職日、「事業所から外す」は別の操作です。退職の場合は在籍期間と本人の明細閲覧をそれぞれ確認します。']} />;
  if (id === 'settings') return <IntegrationGuideContent />;
  if (id === 'security') return <SecurityContent />;
  if (id === 'troubleshooting') return <TroubleshootingContent />;
  return <GlossaryContent />;
}

function ProposalContent() {
  return (
    <Stack spacing={3}>
      <ManualSection title="マニュアル整備の目的" subtitle="CareRecord の導入・運用・教育・監査対応をひとつの文書体系で支える提案です。">
        <Stack spacing={1.5}>
          <Typography>本マニュアルは、現場スタッフが迷わず記録でき、管理者が設定・承認・監査対応を一貫して説明できる状態を目指します。</Typography>
          <ManualCallout title="提案の中核">文字だけの説明ではなく、実際の CareRecord UI コンポーネントで作った操作画面デモを各章に配置します。UI変更時もコンポーネントを追従させやすく、古いスクリーンショットが残るリスクを抑えます。</ManualCallout>
        </Stack>
      </ManualSection>
      <ManualSection title="想定読者と読み方">
        <ManualDefinitionList
          items={[
            { term: '一般スタッフ', description: 'ログイン、自分のシフト、記録作成、内勤記録、自分の履歴、困ったときの確認を中心に読みます。' },
            { term: '管理者', description: '利用者、スタッフ、シフト、記録フォーム、帳票、統計、AI取込、承認フローを中心に読みます。' },
            { term: 'オーナー', description: 'アカウント、ロール、事業所設定、ログ、バックアップ、セキュリティ運用を中心に読みます。' },
          ]}
        />
      </ManualSection>
      <ManualSection title="掲載範囲">
        <Stack spacing={1.5}>
          <ManualStep number={1} title="業務フロー別" body="記録する、シフトを作る、承認する、月次確認する、招待する、といった実務の順序で説明します。" />
          <ManualStep number={2} title="機能リファレンス" body="画面ごとに目的、対象者、操作、注意点、関連機能を整理し、必要な箇所だけ参照できます。" />
          <ManualStep number={3} title="運用・監査" body="権限、ログ、バックアップ、削除、セキュリティなど、運用責任者が説明すべき項目も含めます。" />
        </Stack>
      </ManualSection>
    </Stack>
  );
}

function FeatureContent({ title, audience, related, points, demo }: { title: string; audience: string; related: string; points: string[]; demo: React.ComponentProps<typeof ManualDemo>['kind'] }) {
  return (
    <Stack spacing={3}>
      <TextOnlyContent title={title} audience={audience} related={related} points={points} compact />
      <ManualDemo kind={demo} />
    </Stack>
  );
}

function TextOnlyContent({ title, audience, related, points, compact = false }: { title: string; audience: string; related: string; points: string[]; compact?: boolean }) {
  return (
    <Stack spacing={3}>
      <ManualSection title={compact ? `${title}の掲載内容` : title} subtitle={`対象者: ${audience}`}>
        <Stack spacing={1.5}>
          {points.map((point, index) => <ManualStep key={point} number={index + 1} title={index === 0 ? '目的' : index === 1 ? '基本操作' : '注意点'} body={point} />)}
        </Stack>
      </ManualSection>
      <ManualCallout title="関連機能">{related}</ManualCallout>
    </Stack>
  );
}

function FormSettingsContent() {
  return (
    <Stack spacing={3}>
      <TextOnlyContent title="記録フォーム設定" audience="管理者" related="利用者管理、記録作成、AI一括取込" compact points={['利用者ごとに記録項目を設計し、現場スタッフが迷わず入力できる状態を作ります。', '標準テンプレート、他利用者からのコピー、項目追加、順序変更、必須設定を扱います。', '設定変更後の入力画面への見え方と、既存記録への影響を説明します。']} />
      <Divider />
      <FormSettingsManual />
    </Stack>
  );
}

function ShiftContent() {
  return (
    <Stack spacing={3}>
      <TextOnlyContent title="シフト管理" audience="管理者・スタッフ" related="記録作成、Googleカレンダー、帳票、統計" compact points={['基本パターン、単発シフト、日またぎ、キャンセル、月次展開をまとめて説明します。', '管理者は全体カレンダー、スタッフ別、利用者別で予定を確認します。スタッフは自分のシフトから記録へ進みます。', 'PDF出力とGoogle同期は、運用前に確認すべき重要機能として扱います。']} />
      <Divider />
      <ShiftGuideManual />
    </Stack>
  );
}

function RecordAndAiContent() {
  return (
    <Stack spacing={3}>
      <TextOnlyContent title="記録作成・AI一括取込" audience="スタッフ・管理者" related="自分のシフト、提供記録一覧、記録フォーム設定、統計" compact points={['現場スタッフが日々使う記録作成と、紙・PDFから候補を作るAI取込を一連の流れとして説明します。', '日またぎ夜勤、サービス区間、必須エラー、詳細入力、AIハイライト、レビュー保存までを実UIに近いデモで確認できます。', 'マニュアル内の操作は静的なモックで、保存・削除・AI API呼び出しは実行されません。']} />
      <Divider />
      <RecordAndAiManual />
    </Stack>
  );
}

function AttendanceContent() {
  return (
    <Stack spacing={3}>
      <ManualSection title="自分の勤務状況を確認する">
        <Stack spacing={1.5}>
          <ManualStep number={1} title="マイ勤怠を開く" body="勤怠・シフトの「マイ勤怠」で「勤務」タブを開き、対象月のカレンダーや一覧から日別の勤務実績を確認します。「勤務予定を確認」で自分のシフトへ進めます。" />
          <ManualStep number={2} title="原本と実績を確認する" body="日付を選び、提供記録や内勤記録、承認・訂正の状況を確認します。予定は実績とは別であり、必要な訂正は正式な操作から行います。" />
          <ManualStep number={3} title="給与明細を確認する" body="マイ勤怠内の給与明細から、本人に公開された明細を確認します。未公開の給与や他の職員の給与は表示されません。" />
        </Stack>
      </ManualSection>
      <ManualSection title="勤怠・給与を管理する">
        <Stack spacing={1.5}>
          <ManualStep number={1} title="勤務実績を確認" body="勤怠・給与管理の「勤怠管理」で対象期間と「職員別の勤務実績」を確認し、提供記録・内勤記録の原本や勤務実績、承認・月締めの状況を確認します。" />
          <ManualStep number={2} title="勤務・給与の条件を確認" body="職員・アカウント管理の職員詳細や「勤怠・給与設定」の「運用」「勤務規則」「休日・休暇・上限」「給与条件」から、権限のある範囲で条件を確認します。適用期間や既存の確定履歴に注意してください。" />
          <ManualStep number={3} title="給与管理で締め月と結果を確認" body="「給与管理」で締め月、対象職員、給与期間を確認し、行の「詳細」から計算結果と勤務実績を照合します。給与条件未設定なら「給与条件を設定」で確認し、正式な権限に従って確定・明細公開を行います。" />
        </Stack>
      </ManualSection>
      <ManualCallout title="参考集計と正式給与は別です">従来の統計・予実管理は業務の参考集計です。正式な勤務実績や給与・明細は勤怠管理と給与管理で確認してください。画面や操作の利用可否は、事業所設定と本人の権限によって異なります。</ManualCallout>
    </Stack>
  );
}

function StatisticsContent() {
  return (
    <Stack spacing={3}>
      <TextOnlyContent title="統計・予実管理" audience="管理者" related="シフト管理、提供記録一覧、内勤記録" compact points={['スタッフ別・利用者別に提供時間、勤務時間、内勤時間を確認します。', 'シフト予定と実績記録の差分を確認し、未入力・時間不整合・担当不一致・承認漏れを発見します。', '集計値が想定と異なる場合は、対象期間、承認状態、シフト紐付け、削除状態を確認します。']} />
      <Divider />
      <StatisticsManual />
    </Stack>
  );
}

function IntegrationGuideContent() {
  return (
    <Stack spacing={3}>
      <TextOnlyContent title="Google連携・AI連携・帳票セットアップ" audience="オーナー・管理者" related="事業所設定、利用者設定、シフト管理、提供記録一覧" compact points={['事業所設定の「Google連携」で事業所のGoogleドライブ・Googleカレンダーを設定し、帳票保存とシフト同期を使える状態にします。', '事業所設定の「AI連携」は事業所のAI機能の利用設定です。プロフィールの「外部サービスへのアクセス許可」にある「接続済みAIアプリ」「勤怠・給与データの照会許可」は本人の接続と許可を確認する入口で、事業所の設定とは別です。', 'Google/Microsoftの本人ログインはプロフィールの「ログイン方法」で扱います。事業所のGoogleカレンダー連携とは区別してください。', '利用者設定で帳票テンプレートを作成し、開始時間などの差し込みタグをコピーして帳票へ配置します。', '同期エラー発生時は未同期件数、進捗、修復ボタンの意味を確認して復旧します。']} />
      <Divider />
      <IntegrationGuideManual />
    </Stack>
  );
}

function RolesAndPermissionsContent() {
  return (
    <Stack spacing={3}>
      <TextOnlyContent title="権限とロール" audience="オーナー・管理者" related="職員・アカウント管理、事業所設定、ログ" compact points={['事業所管理の「職員・アカウント管理」の「アカウント」で招待・紐付け・ロール割当を確認し、「ロール・権限」でロール定義を管理します。', '勤怠・給与で扱える職員の範囲、本人閲覧、給与管理は別の権限です。職員名簿を管理できるだけでは給与情報を閲覧できません。', '権限は「全体」「担当のみ」「なし」と、管理機能ごとの許可で構成されます。', '複数ロールを割り当てた場合、より強い権限が有効になります。', 'シフトカレンダーや記録一覧の見え方は、担当割当とロール設定によって変わります。']} />
      <Divider />
      <RolesAndPermissionsManual />
    </Stack>
  );
}

function StartContent() {
  return (
    <Stack spacing={3}>
      <ManualSection title="利用開始の流れ" subtitle="招待を受ける人と、事業所を作る人の両方を説明します。">
        <Stack spacing={1.5}>
          <ManualStep number={1} title="ログイン" body="メール/パスワードまたは Google・Microsoft ログインで CareRecord に入ります。" />
          <ManualStep number={2} title="招待を承諾" body="招待リンクまたは招待コードから事業所へ参加します。招待先の事業所名、対象者名、付与ロールを確認します。" />
          <ManualStep number={3} title="事業所を切り替え" body="複数事業所に所属している場合は、上部バーの事業所名から作業対象を選びます。" />
        </Stack>
      </ManualSection>
      <ManualCallout tone="warning" title="ログインできない場合">招待の期限、メールアドレス、利用規約同意、パスワードポリシー、アカウント停止状態を順に確認します。</ManualCallout>
    </Stack>
  );
}

function CommonContent() {
  return (
    <Stack spacing={3}>
      <ManualSection title="共通画面の見方">
        <ManualDefinitionList
          items={[
            { term: '上部バー', description: '事業所切替、通知、アカウント設定、ログアウトを集約します。' },
            { term: '左サイドバー', description: '記録、AI一括取込、内勤、自分の履歴、シフト、管理系画面へ移動します。権限がないメニューは表示されません。' },
            { term: '通知', description: '承認、差戻し、システムからの連絡などを確認できます。未読はバッジで示されます。' },
            { term: '一覧操作', description: '検索・状態確認は一覧で行い、対象名を選んで詳細を開きます。編集、非表示・再表示、削除は必要な権限に応じて行います。' },
          ]}
        />
      </ManualSection>
      <ManualCallout title="スマホ表示">スマホではサイドバーが折りたたまれ、一覧はカード型表示になります。操作名はアイコンのツールチップや周辺文言と合わせて説明します。</ManualCallout>
    </Stack>
  );
}

function SecurityContent() {
  return (
    <Stack spacing={3}>
      <ManualSection title="セキュリティと監査対応" subtitle="CareRecordは、日々の入力を便利にするだけでなく、介護記録を説明可能な証跡として残す運用を支えます。">
        <ManualDefinitionList
          items={[
            { term: '3省2ガイドラインを意識した証跡', description: '誰が、いつ、どの事業所で、どの記録や権限を操作したかを監査ログとして確認できる設計にします。問い合わせや監査時に説明しやすくなります。' },
            { term: 'アイドルタイムアウト', description: '共用端末や訪問先端末で画面を開いたまま離席した場合のリスクを下げます。ログインし直しにより、本人操作の前提を守ります。' },
            { term: '操作ログのCSVエクスポート', description: '承認、差戻し、権限変更、削除操作などをCSVで出力し、法人内の監査資料や事故調査の根拠として保全できます。' },
            { term: '論理削除と保持期限', description: '誤削除や監査対応に備え、すぐ物理削除せず削除状態・保持期限・バックアップの考え方を運用手順に組み込みます。' },
            { term: '最小権限', description: '一般スタッフには担当のみ、事務担当には必要な帳票・記録範囲だけを付与し、全体権限は管理者に限定します。' },
          ]}
        />
      </ManualSection>
      <ManualCallout tone="success" title="提案ポイント">紙やExcelでは「誰が変更したか」を後から追うのが難しくなります。CareRecordは操作ログ、権限、保持の考え方をセットにして、便利さと説明責任を両立します。</ManualCallout>
      <ManualDemo kind="logs" />
    </Stack>
  );
}

function TroubleshootingContent() {
  return (
    <Stack spacing={3}>
    <ManualSection title="困ったときの確認順" subtitle="現場で止まりやすいポイントを、原因の切り分け順に整理します。">
      <ManualDefinitionList
        items={[
          { term: '画面が見えない', description: '所属事業所、ロール、担当割当、ブラウザ更新を確認します。' },
          { term: '保存できない', description: '必須項目、時刻の前後関係、通信状態、権限、削除/アーカイブ状態を確認します。' },
          { term: 'AI取込が失敗する', description: 'ファイル形式、PDFの単独処理、画像グループ、文字の読み取り品質、処理中断を確認します。' },
          { term: 'シフトが同期されない', description: 'Google連携の認可切れ、未同期件数、対象月、キャンセル状態、手動変更済みシフトを確認します。' },
          { term: '帳票が合わない', description: '承認状態、記録日、シフト紐付け、内勤記録、削除状態、期間指定を確認します。' },
        ]}
      />
    </ManualSection>
    <ManualSection title="Googleカレンダー同期エラーの復旧フロー">
      <Stack spacing={1.5}>
        <ManualStep number={1} title="連携状態を見る" body="事業所設定のGoogleカレンダー連携が連携済みか確認します。認証切れの場合は、連携し直します。" />
        <ManualStep number={2} title="未同期を同期" body="未同期件数が表示されている場合は、まず「未同期を同期」を実行します。通常の復旧はこれで足ります。" />
        <ManualStep number={3} title="同期を修復" body="Google側で予定を削除した、カレンダー内容がずれている、未同期同期で解消しない場合は「同期を修復」で全体を再確認します。" />
      </Stack>
      <ManualCallout tone="warning" title="修復時の注意">手動調整済みシフトは上書き保護の対象です。同期修復はGoogleカレンダーとの整合性回復が目的で、CareRecord側の正しい予定を基準にします。</ManualCallout>
    </ManualSection>
    </Stack>
  );
}

function GlossaryContent() {
  return (
    <ManualSection title="用語集">
      <ManualDefinitionList
        items={[
          { term: '事業所', description: 'CareRecord 上でデータを分離する組織単位です。複数事業所に所属できます。' },
          { term: '利用者', description: '訪問介護記録、シフト、帳票の対象となる人です。' },
          { term: 'スタッフ', description: '名簿上の職員です。ログインアカウントとは別に管理されます。' },
          { term: 'アカウント', description: 'CareRecord にログインするユーザーです。ロールによって操作範囲が決まります。' },
          { term: 'ロール', description: '記録、シフト、内勤、管理機能の権限をまとめた設定です。' },
          { term: '担当のみ', description: '自分に割り当てられた利用者・シフト・記録だけを扱える権限範囲です。' },
          { term: 'ひな形', description: '繰り返しシフトを月次カレンダーへ展開するための基本パターンです。' },
          { term: '承認・差戻し', description: '管理者が記録内容を確認し、確定または修正依頼するための状態です。' },
          { term: '監査ログ', description: '誰がいつ何をしたかを追跡する操作履歴です。' },
          { term: 'バックアップ', description: '障害や監査対応に備えて保存されるデータ保全の仕組みです。' },
        ]}
      />
    </ManualSection>
  );
}
