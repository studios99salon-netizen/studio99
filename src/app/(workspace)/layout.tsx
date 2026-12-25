import type { ReactNode } from 'react';
import Workspace from '../../components/Workspace';
import '../../generated.css';

export { appViewport as viewport } from '../app-viewport';

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <Workspace>{children}</Workspace>;
}
