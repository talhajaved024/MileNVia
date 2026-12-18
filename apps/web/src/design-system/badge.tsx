import { ArrowDown, ArrowUp, Ban, CheckCircle2, Circle, CircleDashed, CircleDot, CirclePause, Eye, type LucideIcon, Minus, OctagonAlert, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AccountDomain, MarketingPriority, MarketingStatus, Role, Specialty, TaskBoard, TaskState } from '@/api/contract';
import { stateGroup, useCatalog } from '@/api/lookups';
import { cn } from '@/lib/cn';

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const tones: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-muted border-border',
  accent: 'bg-accent-soft text-accent-soft-ink border-transparent',
  success: 'bg-success-soft text-success border-transparent',
  warning: 'bg-warning-soft text-warning border-transparent',
  danger: 'bg-danger-soft text-danger border-transparent',
  info: 'bg-info-soft text-info border-transparent',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-xs font-medium [&_svg]:size-3', tones[tone], className)}>
      {children}
    </span>
  );
}

/*
 * Labels, order and choices come from the database catalog (contract 0.21.0, `useCatalog`). Only rendering details
 * (icon, tone) are keyed by code here; they never generate a list, and an unknown code renders with a neutral style
 * and its raw server value.
 */
type Look = { icon: LucideIcon; tone: Tone };
const NEUTRAL: Look = { icon: Circle, tone: 'neutral' };

/** Status is always conveyed by icon + text, never color alone (spec §02 semantics). */
export const STATE_LOOK: Partial<Record<TaskState, Look>> = {
  backlog: { icon: CircleDashed, tone: 'neutral' },
  todo: { icon: Circle, tone: 'info' },
  active: { icon: CircleDot, tone: 'accent' },
  review: { icon: Eye, tone: 'warning' },
  done: { icon: CheckCircle2, tone: 'success' },
  cancelled: { icon: Ban, tone: 'neutral' },
};
export const stateLook = (state: string): Look => STATE_LOOK[state as TaskState] ?? NEUTRAL;

/** `board`: the task's own board, so a bug reads Resolved and Closed where a task reads In Review and Done (0.22.0). */
export function StatusChip({ state, board, className }: { state: TaskState; board?: TaskBoard; className?: string }) {
  const catalog = useCatalog();
  const { icon: Icon, tone } = stateLook(state);
  return (
    <Badge tone={tone} className={className}>
      <Icon aria-hidden="true" />
      {catalog.label(stateGroup(board), state)}
    </Badge>
  );
}

const ROLE_TONE: Partial<Record<Role, Tone>> = {
  ceo: 'accent',
  manager: 'accent',
  team_lead: 'info',
  // Reporting-only account (contract 0.20.0): a distinct tone so it stands out on project rosters; the label carries it.
  bug_reporter: 'warning',
  marketing_department_manager: 'accent',
  marketing_manager: 'info',
};

/** `domain`: the department list the badge sits in, for the server's in-department short label. */
export function RoleBadge({ role, domain }: { role: Role; domain?: AccountDomain }) {
  const catalog = useCatalog();
  return <Badge tone={ROLE_TONE[role] ?? 'neutral'}>{catalog.roleLabel(role, domain)}</Badge>;
}

/**
 * Primary specialty shown as its own field next to the role (never merged into it). The visually hidden prefix
 * keeps the two values distinguishable for screen readers.
 */
export function SpecialtyTag({ specialty, className }: { specialty: Specialty; className?: string }) {
  const catalog = useCatalog();
  if (!specialty) return null;
  return (
    <span className={cn('inline-flex h-5 items-center gap-1 whitespace-nowrap text-xs text-muted', className)}>
      <span className="sr-only">Specialty: </span>
      <Wrench aria-hidden="true" className="size-3" />
      {catalog.specialtyLabel(specialty)}
    </span>
  );
}

/** Marketing tracker status (blank stays blank): icon + text, never colour alone. */
export const MARKETING_STATUS_LOOK: Partial<Record<MarketingStatus, Look>> = {
  planned: { icon: Circle, tone: 'neutral' },
  in_progress: { icon: CircleDot, tone: 'accent' },
  in_review: { icon: Eye, tone: 'warning' },
  blocked: { icon: OctagonAlert, tone: 'danger' },
  on_hold: { icon: CirclePause, tone: 'info' },
  completed: { icon: CheckCircle2, tone: 'success' },
  cancelled: { icon: Ban, tone: 'neutral' },
};
export const marketingStatusLook = (status: string): Look => MARKETING_STATUS_LOOK[status as MarketingStatus] ?? NEUTRAL;

export function MarketingStatusChip({ status }: { status: MarketingStatus }) {
  const catalog = useCatalog();
  const { icon: Icon, tone } = marketingStatusLook(status);
  return <Badge tone={tone}><Icon aria-hidden="true" />{catalog.label('marketingStatuses', status)}</Badge>;
}

const MARKETING_PRIORITY_LOOK: Partial<Record<MarketingPriority, Look>> = {
  high: { icon: ArrowUp, tone: 'danger' },
  medium: { icon: Minus, tone: 'warning' },
  low: { icon: ArrowDown, tone: 'neutral' },
};

export function MarketingPriorityChip({ priority }: { priority: MarketingPriority }) {
  const catalog = useCatalog();
  const { icon: Icon, tone } = MARKETING_PRIORITY_LOOK[priority] ?? NEUTRAL;
  return <Badge tone={tone}><Icon aria-hidden="true" />{catalog.label('marketingPriorities', priority)}</Badge>;
}
