'use client';

import { useEffect, useId, useRef, useSyncExternalStore, type RefObject, type ReactNode } from 'react';
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Container, IconButton, Stack } from '@mui/material';
import { AppButton } from './AppButton';
import { AppDialog, type AppDialogProps } from './AppDialog';
import { InnerPageHeader, ScrollableActions } from './Layout';

export function RecordFormHeader({ title, onClose, actions, disabled = false, titleComponent = 'h6' }: {
  title: ReactNode;
  onClose: () => void;
  actions: ReactNode;
  disabled?: boolean;
  titleComponent?: 'h1' | 'h2' | 'h6';
}) {
  return <InnerPageHeader
    title={title}
    titleComponent={titleComponent}
    icon={<IconButton aria-label="閉じる" edge="start" onClick={onClose} disabled={disabled} sx={{ color: 'action.active' }}><CloseIcon /></IconButton>}
    actions={<ScrollableActions
      aria-label="記録操作"
      role="group"
      tabIndex={0}
      onFocus={({ currentTarget: row, target }) => {
        // A partially visible action may receive Tab focus without the browser scrolling it fully into view.
        if (target === row || row.scrollWidth <= row.clientWidth) return;
        const bounds = row.getBoundingClientRect();
        const button = target.getBoundingClientRect();
        if (button.left < bounds.left) row.scrollLeft += button.left - bounds.left;
        else if (button.right > bounds.right) row.scrollLeft += button.right - bounds.right;
      }}
    >{actions}</ScrollableActions>}
  />;
}

const editableControl = ':is(input:not([type="hidden"]), textarea, select, [role="combobox"]):not(:disabled):not([aria-disabled="true"]):not([aria-hidden="true"])';

function focusRecordField(body: HTMLElement, field: HTMLElement) {
  const target = field.querySelector<HTMLElement>(editableControl) ?? field;
  target.focus({ preventScroll: true });
  // The input can be many rows below the group's top (for example, wrapped staff chips).
  // Move only the form scroller and keep its sticky header in place.
  const targetRect = target.getBoundingClientRect();
  const bodyRect = body.getBoundingClientRect();
  if (targetRect.top < bodyRect.top || targetRect.bottom > bodyRect.bottom) {
    body.scrollTop += targetRect.top - bodyRect.top - 12;
  }
}

// The rendered markers already reflect paired date validation, staff confirmation and
// dynamic sections. Never collect answers, staff names, or non-blocking warnings here.
function InvalidSummary({ bodyRef, attempt }: { attempt: number; bodyRef: RefObject<HTMLDivElement | null> }) {
  function subscribe(refresh: () => void) {
    const body = bodyRef.current;
    if (!body) return () => {};
    const observer = new MutationObserver(refresh);
    observer.observe(body, { subtree: true, childList: true, attributeFilter: ['data-record-invalid'] });
    return () => observer.disconnect();
  }
  function fields() {
    return Array.from(bodyRef.current?.querySelectorAll<HTMLElement>('[data-record-invalid]') ?? []);
  }
  const snapshot = useSyncExternalStore(subscribe,
    () => JSON.stringify(fields().map(field => field.dataset.recordInvalid)), () => '[]');
  const labels: string[] = JSON.parse(snapshot);
  const focusedAttempt = useRef(0);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || focusedAttempt.current === attempt) return;
    // Wait for the current summary to occupy its space before scrolling.
    const current = Array.from(body.querySelectorAll<HTMLElement>('[data-record-invalid]'));
    if (!current.length || snapshot !== JSON.stringify(current.map(field => field.dataset.recordInvalid))) return;
    focusedAttempt.current = attempt;
    focusRecordField(body, current[0]);
  }, [attempt, bodyRef, snapshot]);
  if (!labels.length) return null;
  return <Alert severity="error" role="status">
    入力に不備があります（{labels.length}件）。項目を選ぶと入力欄へ移動します。
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={0.5}>
      {labels.map((label, index) => (
        <AppButton key={index} variant="text" type="button" sx={{ color: 'text.primary', minHeight: 44, overflowWrap: 'anywhere' }}
          onClick={() => {
            const field = fields()[index];
            if (bodyRef.current && field && field.dataset.recordInvalid === label) focusRecordField(bodyRef.current, field);
          }}>{index + 1}. {label || '入力項目'}</AppButton>
      ))}
    </Stack>
  </Alert>;
}

/** The same content width, section spacing and scrolling as the normal record. */
export function RecordFormBody({ children, invalidSubmission = 0, maxWidth = 'md' }: { children: ReactNode; invalidSubmission?: number; maxWidth?: 'md' | 'lg' }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  return <Box ref={bodyRef} sx={{ flexGrow: 1, minHeight: 0, minWidth: 0, overflowY: 'auto', p: { xs: 2, sm: 3 } }}>
    <Container maxWidth={maxWidth} disableGutters sx={{ width: '100%' }}>
      <Stack spacing={{ xs: 2.5, sm: 4 }}>
        {invalidSubmission > 0 && <InvalidSummary attempt={invalidSubmission} bodyRef={bodyRef} />}
        {children}
      </Stack>
    </Container>
  </Box>;
}

export function RecordFormDialog({ title, actions, children, onClose, loading = false, maxWidth = 'md', ...props }: Omit<AppDialogProps, 'title' | 'onClose' | 'header'> & {
  title: string;
  onClose: () => void;
}) {
  const titleId = useId();
  return <AppDialog
    {...props}
    title={title}
    aria-labelledby={titleId}
    maxWidth={maxWidth}
    loading={loading}
    onClose={onClose}
    header={<RecordFormHeader titleComponent="h2" title={<span id={titleId}>{title}</span>} onClose={onClose} disabled={loading} actions={actions} />}
    contentSx={{ p: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}
  >
    <RecordFormBody maxWidth={maxWidth === 'lg' || maxWidth === 'xl' || maxWidth === false ? 'lg' : 'md'}>{children}</RecordFormBody>
  </AppDialog>;
}
