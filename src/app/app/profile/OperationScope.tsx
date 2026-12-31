'use client';

import { createContext, useContext } from 'react';

export const OperationScope = createContext<string | null>(null);
export function useOperationOrgId() {
  return useContext(OperationScope);
}
