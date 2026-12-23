import type { Metadata } from 'next';
import { renderFormalMode } from '../formalModePorts';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function FormalModePage({params}:Readonly<{params:Promise<{decisionId:string}>}>) {
  return renderFormalMode((await params).decisionId,'review');
}
