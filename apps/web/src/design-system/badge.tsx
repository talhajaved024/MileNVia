import { ArrowDown, ArrowUp, Ban, CheckCircle2, Circle, CircleDashed, CircleDot, CirclePause, Eye, type LucideIcon, Minus, OctagonAlert, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AccountDomain, MarketingPriority, MarketingStatus, Role, Specialty, SpecialtyValue, TaskState } from '@/api/contract';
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

/** Status is always conveyed by icon + text, never color alone (spec §02 semantics). */
export const STATE_META: Record<TaskState, { label: string; icon: LucideIcon; tone: Tone }> = {
  backlog: { label: 'Backlog', icon: CircleDashed, tone: 'neutral' },
  todo: { label: 'To Do', icon: Circle, tone: 'info' },
  active: { label: 'In Progress', icon: CircleDot, tone: 'accent' },
  review: { label: 'In Review', icon: Eye, tone: 'warning' },
  done: { label: 'Done', icon: CheckCircle2, tone: 'success' },
  cancelled: { label: 'Cancelled', icon: Ban, tone: 'neutral' },
};

export function StatusChip({ state, className }: { state: TaskState; className?: string }) {
  const meta = STATE_META[state];
  const Icon = meta.icon;
  return (
    <Badge tone={meta.tone} className={className}>
      <Icon aria-hidden="true" />
      {meta.label}
    </Badge>
  );
}

export const ROLE_LABEL: Record<Role, string> = {
  ceo: 'CEO',
  manager: 'Manager Development',
  team_lead: 'Team Lead',
  senior: 'Senior Developer',
  junior: 'Junior Developer',
  trainee: 'Trainee',
  // "Manager (Marketing)" wherever both departments appear; plain "Manager" inside the Marketing department (roleLabelIn).
  marketing_department_manager: 'Manager (Marketing)',
  marketing_manager: 'Marketing Manager',
  marketing_contributor: 'Marketing Contributor',
};

/** Role label inside one department's own lists, forms and menus (contract 0.11.0 handoff). */
export function roleLabelIn(role: Role, domain: AccountDomain): string {
  return domain === 'marketing' && role === 'marketing_department_manager' ? 'Manager' : ROLE_LABEL[role];
}

const ROLE_TONE: Record<Role, Tone> = {
  ceo: 'accent',
  manager: 'accent',
  team_lead: 'info',
  senior: 'neutral',
  junior: 'neutral',
  trainee: 'neutral',
  marketing_department_manager: 'accent',
  marketing_manager: 'info',
  marketing_contributor: 'neutral',
};

/** `domain`: the department list the badge sits in, for the in-department label. */
export function RoleBadge({ role, domain }: { role: Role; domain?: AccountDomain }) {
  return <Badge tone={ROLE_TONE[role]}>{domain ? roleLabelIn(role, domain) : ROLE_LABEL[role]}</Badge>;
}

/** Account domains (contract 0.10.0): the two departments and the separate organization (CEO) section. */
export const DOMAIN_LABEL: Record<AccountDomain, string> = {
  software: 'Software Development',
  marketing: 'Marketing',
  organization: 'Organization',
};

/** Labels from docs/backend/api-handoff.md 0.8.0 (software) and 0.10.0 (marketing). */
export const SPECIALTY_LABEL: Record<SpecialtyValue, string> = {
  creative_design: 'Creative Design',
  video_editing: 'Video Editing',
  content_marketing: 'Content Marketing',
  paid_media: 'Paid Media',
  web_development: 'Web Development',
  frontend: 'Frontend Developer',
  backend: 'Backend Developer',
  database_administration: 'Database Administrator',
  ui_ux: 'UI/UX',
  full_stack: 'Full Stack Developer',
};

export const specialtyLabel = (specialty: Specialty) => (specialty ? SPECIALTY_LABEL[specialty] : 'No specialty');

/**
 * Primary specialty shown as its own field next to the role (never merged into it). The visually hidden prefix
 * keeps the two values distinguishable for screen readers.
 */
export function SpecialtyTag({ specialty, className }: { specialty: Specialty; className?: string }) {
  if (!specialty) return null;
  return (
    <span className={cn('inline-flex h-5 items-center gap-1 whitespace-nowrap text-xs text-muted', className)}>
      <span className="sr-only">Specialty: </span>
      <Wrench aria-hidden="true" className="size-3" />
      {SPECIALTY_LABEL[specialty]}
    </span>
  );
}

/** Marketing tracker status (contract 0.11.0, seven values; blank stays blank): icon + text, never colour alone. */
export const MARKETING_STATUS_META: Record<MarketingStatus, { label: string; icon: LucideIcon; tone: Tone }> = {
  planned: { label: 'Planned', icon: Circle, tone: 'neutral' },
  in_progress: { label: 'In Progress', icon: CircleDot, tone: 'accent' },
  in_review: { label: 'In Review', icon: Eye, tone: 'warning' },
  blocked: { label: 'Blocked', icon: OctagonAlert, tone: 'danger' },
  on_hold: { label: 'On Hold', icon: CirclePause, tone: 'info' },
  completed: { label: 'Completed', icon: CheckCircle2, tone: 'success' },
  cancelled: { label: 'Cancelled', icon: Ban, tone: 'neutral' },
};

export function MarketingStatusChip({ status }: { status: MarketingStatus }) {
  const meta = MARKETING_STATUS_META[status];
  const Icon = meta.icon;
  return <Badge tone={meta.tone}><Icon aria-hidden="true" />{meta.label}</Badge>;
}

export const MARKETING_PRIORITY_META: Record<MarketingPriority, { label: string; icon: LucideIcon; tone: Tone }> = {
  high: { label: 'High', icon: ArrowUp, tone: 'danger' },
  medium: { label: 'Medium', icon: Minus, tone: 'warning' },
  low: { label: 'Low', icon: ArrowDown, tone: 'neutral' },
};

export function MarketingPriorityChip({ priority }: { priority: MarketingPriority }) {
  const meta = MARKETING_PRIORITY_META[priority];
  const Icon = meta.icon;
  return <Badge tone={meta.tone}><Icon aria-hidden="true" />{meta.label}</Badge>;
}
