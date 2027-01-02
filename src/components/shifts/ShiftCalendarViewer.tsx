'use client';

import React, { forwardRef, useEffect, useRef } from 'react';
import { AppButton } from '@/components/ui';
import { designTokens } from '@/theme';
import { Box, Typography, useMediaQuery } from '@/components/ui/mui';
import FullCalendar from '@fullcalendar/react';
import { EventInput, EventMountArg, EventClickArg, DateSelectArg, EventDropArg, DatesSetArg, EventContentArg } from '@fullcalendar/core';
import { EventResizeDoneArg } from '@fullcalendar/interaction';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import listPlugin from '@fullcalendar/list';
import interactionPlugin from '@fullcalendar/interaction';
import type { ShiftReportStatus } from '@/features/shifts/types';
import { getReportStatusLabel } from '@/utils/reportStatus';

type HeaderToolbarConfig = {
    left?: string;
    center?: string;
    right?: string;
} | false;

type Props = {
    calendarRef?: React.Ref<FullCalendar>;
    events: EventInput[];
    initialView: string;
    initialDate?: string | Date;
    selectedEventId?: string;
    showEventAction?: boolean;
    headerToolbar: HeaderToolbarConfig;
    buttonText?: Record<string, string>;
    selectable?: boolean;
    editable?: boolean; // ★追加：D&Dとリサイズを許可するか
    onEventMount?: (info: EventMountArg) => void;
    onEventClick?: (info: EventClickArg) => void;
    onDateSelect?: (info: DateSelectArg) => void;
    onEventDrop?: (info: EventDropArg) => void;         // ★追加：D&D完了時
    onEventResize?: (info: EventResizeDoneArg) => void; // ★追加：リサイズ完了時
    onDatesSet?: (info: DatesSetArg) => void;
    noEventsText?: string;
    /** Compact fixed-month candidate calendar. Never shows saved-shift controls. */
    monthPreview?: boolean;
};

export const ShiftCalendarViewer = forwardRef<FullCalendar, Props>(({
    calendarRef, events, initialView, initialDate, selectedEventId, showEventAction, headerToolbar, buttonText, selectable = false, editable = false,
    onEventMount, onEventClick, onDateSelect, onEventDrop, onEventResize, onDatesSet, noEventsText, monthPreview = false
}, ref) => {
    const touch = useMediaQuery('(any-pointer: coarse), (hover: none)');

    const calendarRoot = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const root = calendarRoot.current;
        if (!root) return;
        // FullCalendar v6 assigns role=img to an unlabeled decorative built-in
        // arrow. Its contextual title comes from buttonHints. Give the parent
        // control that name and hide the redundant icon from assistive tech.
        const labelArrows = () => {
            root.querySelectorAll<HTMLButtonElement>('.fc-prev-button, .fc-next-button').forEach(button => {
                const hint = button.title;
                if (hint) button.setAttribute('aria-label', hint);
                button.querySelector('.fc-icon')?.setAttribute('aria-hidden', 'true');
            });
        };
        labelArrows();
        if (typeof MutationObserver === 'undefined') return;
        const observer = new MutationObserver(labelArrows);
        observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
        return () => observer.disconnect();
    }, []);

    const handleEventMount = (info: EventMountArg) => {
        // FullCalendar handles Enter/Space. Only label the interactive grid events it creates.
        if (!info.view.type.startsWith('list') && info.el.matches('[tabindex="0"]')) {
            info.el.setAttribute('role', info.event.extendedProps.recordHref ? 'link' : 'button');
        }
        onEventMount?.(info);
    };

    const renderEventContent = (arg: EventContentArg) => {
        const statuses = (arg.event.extendedProps.reportStatuses ?? []) as ShiftReportStatus[];
        const staffNames = (arg.event.extendedProps.staffNames ?? '') as string;

        if (!arg.view.type.startsWith('list')) {
            return (
                <Box component="span" className="shift-calendar-event-content">
                    {arg.timeText && (
                        <Box component="span" className="shift-calendar-event-time">
                            {arg.timeText}
                        </Box>
                    )}
                    <Box component="span" className="shift-calendar-event-title">
                        {arg.event.title}
                    </Box>
                    {staffNames && (
                        <Box component="span" className="shift-calendar-event-staff">
                            {staffNames}
                        </Box>
                    )}
                </Box>
            );
        }

        return (
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap', minWidth: 0 }}>
                {arg.event.extendedProps.recordHref ? (
                    <Box component="a" href={arg.event.extendedProps.recordHref} sx={{ overflowWrap: 'anywhere', color: 'primary.dark',
                        display: 'inline-flex', alignItems: 'center', minHeight: 44, minWidth: 44 }}>
                        {arg.event.title}
                    </Box>
                ) : showEventAction ? (
                    <AppButton variant="text" aria-pressed={selectedEventId === undefined ? undefined : arg.event.id === selectedEventId}
                        sx={{ color: 'primary.dark', minHeight: 44, px: 0.5, textAlign: 'left', overflowWrap: 'anywhere' }}>
                        {arg.event.title}
                    </AppButton>
                ) : <Box component="span" sx={{ overflowWrap: 'anywhere' }}>{arg.event.title}</Box>}
                {staffNames && <Typography component="span" variant="body2">担当　{staffNames}</Typography>}
                <Typography component="span" variant="body2" color="text.secondary">
                    {statuses.length ? statuses.slice(0, 2).map(report =>
                        (report.is_primary ? '主記録 ' : '') + getReportStatusLabel(report.status ?? '', '記録あり')
                    ).join('、') : '未作成'}
                    {statuses.length > 2 && ` ほか${statuses.length - 2}件`}
                </Typography>
            </Box>
        );
    };

    return (
        <Box ref={calendarRoot} sx={(theme) => ({
            display: 'flex',
            flexDirection: 'column',
            height: monthPreview ? 'auto' : { xs: '72vh', md: 'calc(100vh - 252px)' },
            minHeight: monthPreview ? 0 : { xs: 540, md: 620 },
            minWidth: 0,
            bgcolor: 'background.paper',
            '& .fc': {
                height: monthPreview ? 'auto' : '100%',
                bgcolor: theme.palette.background.paper,
                '--fc-button-text-color': theme.palette.text.primary,
                '--fc-button-bg-color': theme.palette.background.paper,
                '--fc-button-border-color': theme.palette.text.secondary,
                '--fc-button-hover-bg-color': theme.palette.action.hover,
                '--fc-button-hover-border-color': theme.palette.primary.main,
                '--fc-button-active-bg-color': theme.palette.action.selected,
                '--fc-button-active-border-color': theme.palette.primary.main,
                '--fc-today-bg-color': theme.palette.background.tint,
                '--fc-border-color': theme.palette.divider,
                '--fc-event-bg-color': theme.palette.primary.main,
                '--fc-event-border-color': theme.palette.primary.main,
                '--fc-event-text-color': theme.palette.primary.contrastText,
                fontFamily: 'inherit',
            },
            '& .fc-header-toolbar': {
                alignItems: 'center',
                gap: 1,
                marginBottom: '12px !important',
                flexWrap: 'wrap',
            },
            '& .fc-toolbar-chunk, & .fc-button-group': {
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                minWidth: 0,
                gap: 0.5,
                '& > *': { marginInline: '0 !important' },
            },
            '& .fc-button': {
                minWidth: designTokens.desktop.button,
                minHeight: designTokens.desktop.button,
                '@media (any-pointer: coarse), (hover: none)': { minWidth: designTokens.touch.button, minHeight: designTokens.touch.button },
                borderRadius: `${designTokens.radius.capsule} !important`,
                px: '12px !important',
                textTransform: 'none',
                fontWeight: 500,
                boxShadow: 'none !important',
            },
            '& .fc-button:focus-visible, & .fc-event:focus-visible, & .fc-list-event-title a:focus-visible': {
                outline: '3px solid', outlineColor: 'primary.dark', outlineOffset: 1,
            },
            '& .fc-button-primary:not(:disabled).fc-button-active': {
                color: 'primary.dark',
                boxShadow: `inset 0 0 0 1px ${theme.palette.primary.main} !important`,
                '@media (forced-colors: active)': { border: '2px solid Highlight' },
            },
            '& .fc-toolbar-title': { fontSize: '1.125rem', fontWeight: 500, color: theme.palette.text.primary },
            '& .fc-view-harness': {
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: 'background.paper',
                overflowX: 'auto',
            },
            // Allow room for a 44px event, cell margins and the scrollbar. Keep the toolbar and list fluid.
            '& .fc-dayGridMonth-view': { minWidth: { xs: 7 * 52, md: 7 * 58 } },
            '& .fc-timeGridWeek-view': { minWidth: 'calc(7 * 54px + 5rem)' },
            '& .fc-scrollgrid': { border: '0 !important', borderRadius: 'inherit', overflow: 'hidden' },
            '& .fc-more-popover': {
                zIndex: `${theme.zIndex.modal + 1} !important`,
                maxHeight: 'min(60vh, 420px)',
                overflowY: 'auto',
            },
            '& .fc-col-header-cell': { bgcolor: 'background.subtle' },
            '& .fc-col-header-cell-cushion': {
                color: theme.palette.text.secondary,
                padding: '9px 0',
                fontSize: '0.82rem',
                fontWeight: 500,
            },
            '& .fc-daygrid-day-number': {
                color: theme.palette.text.primary,
                fontSize: '0.82rem',
                fontWeight: 500,
                padding: '7px 8px',
            },
            '& .fc-day-other .fc-daygrid-day-number': { color: theme.palette.text.disabled },
            '& .fc-daygrid-day.fc-day-today': { bgcolor: 'action.selected' },
            '& .fc-daygrid-day-frame': { minHeight: monthPreview ? 72 : 96 },
            ...(monthPreview && { '& .fc-daygrid-event.shift-calendar-event.is-selected': {
                outline: '2px solid', outlineColor: 'primary.dark', outlineOffset: -2,
            } }),
            '& .fc-daygrid-event-harness': { marginInline: { xs: 0, md: '3px' } },
            // Soften the individually selectable shifts, not the calendar's grid cells.
            '& .fc-daygrid-event.shift-calendar-event': {
                display: 'block',
                borderRadius: '8px',
                border: '1px solid transparent',
                py: '3px', px: { xs: '2px', md: '6px' },
                '@media (any-pointer: coarse), (hover: none)': { minHeight: 44 },
                marginTop: '3px',
                cursor: 'pointer',
                boxShadow: 'none',
                overflow: 'hidden',
            },
            '& .fc-daygrid-event.shift-calendar-event:hover': {
                filter: 'brightness(0.96)',
            },
            // FullCalendar sets the event's foreground on its inner wrapper.
            '& .shift-calendar-event.is-cancelled .shift-calendar-event-content': {
                color: 'text.secondary',
                textDecoration: 'line-through',
            },
            '& .shift-calendar-event-content': {
                display: 'grid',
                gap: '1px',
                minWidth: 0,
                lineHeight: 1.25,
            },
            '& .shift-calendar-event-time': {
                fontSize: '0.8125rem',
                fontWeight: 500,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
            },
            '& .shift-calendar-event-title': {
                fontSize: '0.875rem',
                fontWeight: 500,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
            },
            '& .shift-calendar-event-staff': {
                fontSize: '0.8125rem',
                fontWeight: 400,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
            },
            '& .fc-timegrid-event.shift-calendar-event': {
                borderRadius: '8px',
                padding: '4px 6px',
                boxShadow: 'none',
            },
            '& .fc-timegrid-slot': { height: 34 },
            '& .fc-list': { border: 0, overflow: 'hidden' },
            '& .fc-list-day-cushion': { backgroundColor: `${theme.palette.background.subtle} !important`, color: 'text.primary', fontWeight: 500 },
            '& .fc-list-event td': { height: 44, px: 1 },
            '& .fc-list-event-time': { fontVariantNumeric: 'tabular-nums', whiteSpace: 'normal' },
            '& .fc-list-event:hover td': { backgroundColor: theme.palette.background.subtle, cursor: 'pointer' },
            '& .fc-list-event.is-selected td': { bgcolor: 'action.selected' },
            '& .fc-list-event.is-selected td:first-of-type': { borderLeft: 3, borderColor: 'primary.main' },
            '& .fc-list-event-title': { overflowWrap: 'anywhere', color: 'text.primary' },
            '& .fc-event.is-cancelled:not([tabindex]), & .fc-event.is-cancelled:not([tabindex]) td': { cursor: 'default' },
            '& .fc-event-dragging': { opacity: 0.8 },
            '& .fc-event-resizing': { opacity: 0.8 },
        })}>
            <FullCalendar
                ref={calendarRef ?? ref}
                // rrulePlugin を削除（実体化方式になったため不要）
                plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
                initialView={initialView}
                initialDate={initialDate}
                headerToolbar={headerToolbar}
                // Use the calendar's native previous/next chevrons. Keep
                // the labels contextual (month/week) for its own navigation buttons.
                buttonHints={{
                    prev: (_: string, unit: string) => unit === 'month' ? '前月' : unit === 'week' ? '前週' : '前の期間',
                    next: (_: string, unit: string) => unit === 'month' ? '翌月' : unit === 'week' ? '翌週' : '次の期間',
                }}
                buttonText={{ today: '今日', ...buttonText }}
                locale="ja"
                events={events}
                selectable={selectable}
                editable={editable}
                eventDrop={onEventDrop}
                eventResize={onEventResize}
                datesSet={onDatesSet}
                displayEventTime={true}
                eventTimeFormat={{ hour: 'numeric', minute: '2-digit', meridiem: false, hour12: false }}
                select={onDateSelect}
                eventDidMount={handleEventMount}
                // FullCalendar reserves 1px below a weekly event.
                {...(touch && { eventMinHeight: 45 })}
                eventClick={onEventClick}
                eventContent={renderEventContent}
                eventClassNames={(arg) => [
                    'shift-calendar-event',
                    arg.event.id === selectedEventId ? 'is-selected' : '',
                    arg.event.extendedProps.isCancelled ? 'is-cancelled' : '',
                ].filter(Boolean)}
                eventDisplay="block"
                // 月間ビューでも同日のシフトを省略せず、すべて一覧できるようにする。
                dayMaxEvents={false}
                expandRows={true}
                handleWindowResize={true}
                height={monthPreview ? 'auto' : '100%'}
                noEventsText={noEventsText}
            />
        </Box>
    );
});

ShiftCalendarViewer.displayName = 'ShiftCalendarViewer';
