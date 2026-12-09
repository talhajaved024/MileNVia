import { cn } from '@/lib/cn';
import { initials } from '@/lib/format';

// Deterministic, muted hue per person so avatars are distinguishable but calm.
function hueFor(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** `decorative` hides the avatar from assistive tech when an adjacent label already names the person. */
export function Avatar({ name, id, size = 'md', className, decorative = false }: { name: string; id?: string; size?: 'sm' | 'md' | 'lg'; className?: string; decorative?: boolean }) {
  const hue = hueFor(id ?? name);
  return (
    <span
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name, title: name })}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ring-2 ring-surface',
        size === 'sm' && 'size-6 text-[10px]',
        size === 'md' && 'size-7 text-[11px]',
        size === 'lg' && 'size-10 text-sm',
        className,
      )}
      style={{ background: `hsl(${hue} 55% 88%)`, color: `hsl(${hue} 60% 24%)` }}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarGroup({ people, max = 4, label }: { people: Array<{ id: string; name: string }>; max?: number; label: string }) {
  const shown = people.slice(0, max);
  const rest = people.length - shown.length;
  return (
    <div className="flex items-center -space-x-1.5" role="group" aria-label={label}>
      {shown.map((p) => (
        <Avatar key={p.id} id={p.id} name={p.name} size="sm" />
      ))}
      {rest > 0 ? (
        <span className="inline-flex size-6 items-center justify-center rounded-full bg-surface-3 text-[10px] font-semibold text-muted ring-2 ring-surface" aria-label={`and ${rest} more`}>
          +{rest}
        </span>
      ) : null}
    </div>
  );
}
