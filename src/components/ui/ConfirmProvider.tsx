// src/components/ui/ConfirmProvider.tsx
'use client';

import React, { createContext, useContext, useState, useCallback, useMemo, useRef, useEffect, ReactNode } from 'react';
import { DialogContentText } from '@mui/material';
import { AppButton } from './AppButton';
import { AppDialog } from './AppDialog';
import { AppTextField } from './Fields';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';

export type ConfirmOptions = {
    title?: string;
    message: React.ReactNode;
    confirmText?: string;
    cancelText?: string;
    confirmColor?: 'primary' | 'error' | 'warning';
    // 指定時はテキスト入力欄を表示し、文字列が一致するまで実行ボタンを無効化する
    requireText?: string;
};

type ConfirmContextType = {
    confirm: (options: ConfirmOptions) => Promise<boolean>;
};

type PendingConfirmation = {
    options: ConfirmOptions;
    session: AbortSignal;
    resolve: (value: boolean) => void;
    onAbort: () => void;
};

const ConfirmContext = createContext<ConfirmContextType | undefined>(undefined);

export const ConfirmProvider = ({ children }: { children: ReactNode }) => {
    const [pending, setPending] = useState<PendingConfirmation | null>(null);
    const [inputValue, setInputValue] = useState('');
    const active = useRef<PendingConfirmation | null>(null);

    // Resolve exactly the dialog that owned the response. A stale click or
    // abort may not settle a later confirmation in the same document.
    const settle = useCallback((entry: PendingConfirmation, result: boolean) => {
        if (active.current !== entry) return;
        active.current = null;
        entry.session.removeEventListener('abort', entry.onAbort);
        setPending(null);
        setInputValue('');
        entry.resolve(result && !entry.session.aborted);
    }, []);

    const confirm = useCallback((opts: ConfirmOptions) => {
        const session = captureWorkspaceSession();
        if (session.aborted) return Promise.resolve(false);
        if (active.current) settle(active.current, false);
        return new Promise<boolean>((resolve) => {
            const entry: PendingConfirmation = {
                options: opts, session, resolve, onAbort: () => settle(entry, false),
            };
            active.current = entry;
            session.addEventListener('abort', entry.onAbort, { once: true });
            setInputValue('');
            setPending(entry);
        });
    }, [settle]);

    useEffect(() => () => {
        const entry = active.current;
        if (!entry) return;
        active.current = null;
        entry.session.removeEventListener('abort', entry.onAbort);
        entry.resolve(false);
    }, []);

    const options = pending?.options ?? { message: '' };
    const handleClose = (result: boolean) => {
        if (pending) settle(pending, result);
    };
    const requireMismatch = options.requireText != null && inputValue !== options.requireText;
    const contextValue = useMemo(() => ({ confirm }), [confirm]);

    return (
        <ConfirmContext.Provider value={contextValue}>
            {children}
            {pending && <AppDialog
                open
                onClose={() => handleClose(false)}
                maxWidth="xs"
                title={options.title ?? '確認'}
                dividers={false}
                actions={(
                    <>
                        <AppButton variant="text" intent="secondary" onClick={() => handleClose(false)}>
                            {options.cancelText ?? 'キャンセル'}
                        </AppButton>
                        <AppButton
                            onClick={() => handleClose(true)}
                            intent={options.confirmColor === 'error' ? 'danger' : options.confirmColor === 'warning' ? 'warning' : 'primary'}
                            disabled={requireMismatch}
                        >
                            {options.confirmText ?? 'OK'}
                        </AppButton>
                    </>
                )}
            >
                    <DialogContentText component="div" sx={{ whiteSpace: 'pre-line' }}>
                        {options.message}
                    </DialogContentText>
                    {options.requireText != null && (
                        <AppTextField
                            autoFocus
                            fullWidth
                            size="small"
                            margin="dense"
                            placeholder={options.requireText}
                            value={inputValue}
                            onChange={(e) => { if (active.current === pending && !pending.session.aborted) setInputValue(e.target.value); }}
                            sx={{ mt: 2 }}
                        />
                    )}
            </AppDialog>}
        </ConfirmContext.Provider>
    );
};

export const useConfirm = () => {
    const context = useContext(ConfirmContext);
    if (!context) throw new Error('useConfirm must be used within a ConfirmProvider');
    return context.confirm;
};
