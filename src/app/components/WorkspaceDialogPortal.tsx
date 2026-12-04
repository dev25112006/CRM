'use client';

import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

export function createWorkspaceDialogPortal(children: ReactNode) {
  if (typeof document === 'undefined') return null;
  const target = document.querySelector('.app-shell') ?? document.body;
  return createPortal(children, target);
}
