'use client';

import { createContext, useContext } from 'react';

type Menu = Readonly<{ operations?: string; attendance?: string }>;
export const OperationScope = createContext<Menu>({});
export function useOperationScope() {
  return useContext(OperationScope);
}
