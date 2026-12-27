'use client';

import Link from 'next/link';
import { useContext, type ComponentPropsWithRef } from 'react';
import { RecordMenuGuardContext } from '@/context/RecordMenuGuard';

export default function RecordMenuLink({ href, onClickCapture, ...props }: ComponentPropsWithRef<typeof Link>) {
  const menu = useContext(RecordMenuGuardContext);
  return <Link {...props} href={href} onClickCapture={event => {
    onClickCapture?.(event);
    // The current form remains mounted for modified or new-tab clicks.
    const anchor = event.currentTarget;
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey &&
        !event.altKey && (!anchor.target || anchor.target === '_self') && !anchor.hasAttribute('download') &&
        typeof href === 'string' && href.startsWith('/app/') && menu?.shouldBlock(href)) {
      event.preventDefault();
    }
  }} />;
}
