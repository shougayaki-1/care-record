import {
  Box,
  Chip,
  Stack,
  Typography,
  type BoxProps,
  type ChipProps,
  type PaperProps,
  type StackProps,
} from '@mui/material';
import type { ReactNode } from 'react';

export function PageLayout({ children, sx, ...props }: BoxProps) {
  return (
    <Box
      {...props}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        minWidth: 0,
        bgcolor: 'background.paper',
        ...sx,
      }}
    >
      {children}
    </Box>
  );
}

export interface PageBodyProps extends Omit<BoxProps, 'maxWidth'> {
  maxWidth?: BoxProps['maxWidth'] | false;
}

export function PageBody({ children, maxWidth = 'lg', sx, ...props }: PageBodyProps) {
  const content = maxWidth === false ? children : (
    <Box sx={{ width: '100%', maxWidth, mx: 'auto', minWidth: 0 }}>{children}</Box>
  );

  return (
    <Box
      {...props}
      sx={{
        flexGrow: 1,
        minHeight: 0,
        minWidth: 0,
        overflowY: 'auto',
        overflowWrap: 'anywhere',
        bgcolor: 'background.paper',
        p: { xs: 1.5, sm: 2, md: 3 },
        ...sx,
      }}
    >
      {content}
    </Box>
  );
}

export function PageContainer({ children, sx, ...props }: BoxProps) {
  return <PageBody {...props} sx={sx}>{children}</PageBody>;
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={2} mb={2}>
      <Box sx={{minWidth:0}}>
        <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500 }}>{title}</Typography>
        {description && <Typography color="text.secondary" mt={0.5}>{description}</Typography>}
      </Box>
      {actions && <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{minWidth:0}}>{actions}</Stack>}
    </Stack>
  );
}

export function InnerPageHeader({
  icon,
  title,
  actions,
  titleComponent = 'h6',
}: {
  icon?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
  titleComponent?: 'h1' | 'h2' | 'h6';
}) {
  return (
    <Box
      sx={{
        minHeight: 64,
        minWidth: 0,
        maxHeight: '50%',
        overflowY: 'auto',
        flexShrink: 0,
        borderBottom: 1,
        borderColor: 'divider',
        bgcolor: 'background.paper',
        display: 'flex',
        flexDirection: { xs: actions ? 'column' : 'row', sm: 'row' },
        alignItems: 'center',
        justifyContent: 'space-between',
        px: { xs: 2, sm: 3.5 },
        py: { xs: actions ? 1.25 : 0, sm: 0 },
        gap: { xs: 1, sm: 2 },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1, sm: 2 }, width: { xs: '100%', sm: 'auto' }, flexGrow: 1, minWidth: 0 }}>
        {icon && <Box sx={{ color: 'action.active', display: 'flex', flexShrink: 0 }}>{icon}</Box>}
        <Typography
          variant={titleComponent === 'h2' ? 'h6' : 'h5'}
          component={titleComponent}
          color="text.primary"
          sx={{ flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.35, fontSize: titleComponent === 'h2' ? '1.0625rem' : '1.125rem', fontWeight: 500 }}
        >
          {title}
        </Typography>
      </Box>
      {actions && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: { xs: 'flex-end', sm: 'flex-start' },
            gap: 1,
            flexWrap: 'wrap',
            minWidth: 0,
            maxWidth: '100%',
            width: { xs: '100%', sm: 'auto' },
          }}
        >
          {actions}
        </Box>
      )}
    </Box>
  );
}

export function PageToolbar({ children, sx, ...props }: BoxProps) {
  return (
    <Box
      {...props}
      sx={{
        display: 'flex',
        flexDirection: { xs: 'column', sm: 'row' },
        alignItems: { xs: 'stretch', sm: 'center' },
        justifyContent: 'space-between',
        gap: 1.5,
        mb: 2,
        minWidth: 0,
        ...sx,
      }}
    >
      {children}
    </Box>
  );
}

export function PageSection({ children, sx, ...props }: BoxProps) {
  return (
    <Box
      {...props}
      sx={{
        py: { xs: 1.5, sm: 2 },
        borderTop: 1,
        borderColor: 'divider',
        minWidth: 0,
        '&:first-of-type': { borderTop: 0, pt: 0 },
        ...sx,
      }}
    >
      {children}
    </Box>
  );
}

export function SectionCard({ children, sx, ...props }: PaperProps) {
  const boxProps = { ...props };
  delete boxProps.elevation;
  delete boxProps.square;
  delete boxProps.variant;
  return (
    <PageSection
      {...(boxProps as BoxProps)}
      sx={{
        py: { xs: 1.5, md: 2 },
        bgcolor: 'background.paper',
        ...sx,
      }}
    >
      {children}
    </PageSection>
  );
}

export function EmptyState({ title = 'データがありません', description, action }: { title?: ReactNode; description?: ReactNode; action?: ReactNode }) {
  return (
    <Stack role="status" alignItems="center" textAlign="center" spacing={1.5} sx={{ py: 6, px: 2 }}>
      <Typography component="p" variant="subtitle1">{title}</Typography>
      {description && <Typography variant="body2" color="text.secondary">{description}</Typography>}
      {action}
    </Stack>
  );
}

export type StatusTone = 'default' | 'success' | 'warning' | 'error' | 'info';
export function StatusChip({ tone = 'default', ...props }: Omit<ChipProps, 'color'> & { tone?: StatusTone }) {
  // Removable filters and interactive chips retain their own keyboard/touch behavior.
  if (props.onClick || props.onDelete || props.clickable || props.component) {
    return <Chip color={tone} variant="outlined" {...props} />;
  }
  const { sx, ...rest } = props;
  return <Chip {...rest} variant="outlined" sx={[
    {
      height: 'auto', border: 0, borderRadius: 0, bgcolor: 'transparent',
      fontWeight: 400, color: tone === 'error' ? 'error.main' : 'text.primary',
      '& .MuiChip-label': { p: 0, whiteSpace: 'normal', overflowWrap: 'anywhere' },
    },
    ...(Array.isArray(sx) ? sx : [sx]),
  ]} />;
}

// A direct link or a text resize can leave the current page outside a horizontal
// menu. Move that menu only, without taking focus or scrolling the document.
export function revealCurrentLink(link: HTMLElement | null) {
  const row = link?.parentElement;
  if (!link || !row) return;
  const reveal = () => {
    if (row.scrollWidth <= row.clientWidth) return;
    const bounds = row.getBoundingClientRect();
    const focused = document.activeElement;
    const target = (focused && row.contains(focused) ? focused : link).getBoundingClientRect();
    if (target.left < bounds.left) row.scrollLeft -= Math.ceil(bounds.left - target.left);
    else if (target.right > bounds.right) row.scrollLeft += Math.ceil(target.right - bounds.right);
  };
  reveal();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(reveal);
  observer.observe(row);
  observer.observe(link);
  return () => observer.disconnect();
}

/** Keep whole actions reachable when their combined width exceeds the header. */
export function ScrollableActions({ children, sx, ...props }: StackProps) {
  return (
    <Stack
      direction="row"
      spacing={1}
      useFlexGap
      flexWrap="nowrap"
      justifyContent="safe flex-end"
      {...props}
      sx={[
        {
          minWidth: 0,
          maxWidth: '100%',
          overflowX: 'auto',
          overflowY: 'hidden',
          WebkitOverflowScrolling: 'touch',
          '& > *': { flexShrink: 0, whiteSpace: 'nowrap', maxWidth: 'none' },
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
    </Stack>
  );
}
