import type { ReactNode } from 'react';
import type { AssistantTileSize } from '../../shared/types';
import type { TileAttentionState } from './schedule-model';

interface AssistantTileProps {
  ariaLabel: string;
  attention: TileAttentionState;
  children: ReactNode;
  focused: boolean;
  size: AssistantTileSize;
  statusText: string;
}

function AssistantTile({
  ariaLabel,
  attention,
  children,
  focused,
  size,
  statusText,
}: AssistantTileProps) {
  return (
    <section
      aria-label={ariaLabel}
      className="assistant-tile"
      data-attention={attention}
      data-focused={focused ? 'true' : 'false'}
      data-size={size}
    >
      <span aria-hidden="true" className="attention-spine" />
      {children}
      <span aria-live="polite" className="visually-hidden">{statusText}</span>
    </section>
  );
}

export default AssistantTile;
