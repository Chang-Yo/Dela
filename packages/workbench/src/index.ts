import type { ComponentType } from 'react';
import { Toaster as Toasts } from '@dela-internal/components/toaster';
export { Workbench } from './Workbench';
export type { WorkbenchProps, ExplorerSectionProps } from './host';
export { createWorkbenchLayout, previewable } from './layout-store';
export * from './layout';
export { walkGroups, parseWorkbenchLayout, findGroup, createDefaultLayout } from './layout-schema';
export const Toaster: ComponentType = Toasts;
