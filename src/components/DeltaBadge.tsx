import { fmtSignedPct } from '../lib/data';
import { IconDown, IconUp } from './Icons';

export function DeltaBadge({ delta }: { delta: number | null }) {
  if (delta == null) return null;
  const dir = delta > 0.0005 ? 'up' : delta < -0.0005 ? 'down' : 'flat';
  return (
    <span className={`delta ${dir}`}>
      {dir === 'up' ? <IconUp size={11} /> : dir === 'down' ? <IconDown size={11} /> : null}
      {fmtSignedPct(delta)}
    </span>
  );
}
