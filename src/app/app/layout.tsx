import AppLayout from '@/components/layout/AppLayout';
import { isAiImportEnabled, isReportImageRecoveryEnabled } from '@/lib/env/server';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <AppLayout aiImportEnabled={isAiImportEnabled()} reportImageRecoveryEnabled={isReportImageRecoveryEnabled()}>{children}</AppLayout>;
}
