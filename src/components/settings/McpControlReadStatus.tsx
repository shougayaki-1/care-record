import { Alert, CircularProgress } from '@/components/ui/mui';
import { AppButton } from '@/components/ui';

type Props = { feature: string; loading: boolean; retryLoad: () => void };

export function McpControlReadStatus({ feature, loading, retryLoad }: Props) {
  if (loading) return <CircularProgress size={24} aria-label={`${feature}の設定を読み込み中`} />;
  return (
    <Alert severity="error">
      {feature}の設定を取得できませんでした。
      <AppButton intent="secondary" variant="text" size="small" onClick={retryLoad}
        aria-label={`${feature}の設定取得を再試行`}>
        設定取得を再試行
      </AppButton>
    </Alert>
  );
}
