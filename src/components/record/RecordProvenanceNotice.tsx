'use client';

import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/mui';
import { supabase } from '@/lib/supabase';

type Provenance = 'pending' | 'absent' | 'confirmed' | 'unavailable';

export function RecordProvenanceNotice({ reportId }: { reportId: string }) {
  const [provenance, setProvenance] = useState<Provenance>('pending');

  useEffect(() => {
    let active = true;
    async function verify() {
      let next: Provenance = 'unavailable';
      try {
        const { data, error } = await supabase
          .from('ai_import_provenance')
          .select('report_id')
          .eq('report_id', reportId)
          .maybeSingle();

        if (!error) {
          if (data === null) next = 'absent';
          else if (data?.report_id === reportId) next = 'confirmed';
        }
      } catch {
        // This optional notice should not affect the record workflow or expose transport details.
      }
      if (active) setProvenance(next);
    }
    void verify();
    return () => { active = false; };
  }, [reportId]);

  if (provenance === 'confirmed') {
    return (
      <Alert severity="warning">
        AIが紙の記録から作成した下書きです。送信・承認前に原本と照合し、特に日付・チェック・丸印・特記事項を確認してください。
      </Alert>
    );
  }
  if (provenance === 'unavailable') {
    return (
      <Alert severity="warning">
        AI下書きかどうかを確認できませんでした。原本がある場合は、送信・承認前に照合してください。
      </Alert>
    );
  }
  return null;
}
