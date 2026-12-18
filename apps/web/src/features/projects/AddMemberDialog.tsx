import { Lock, Search, Share2 } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useEffect, useId, useRef, useState } from 'react';
import type { Candidate, Project } from '@/api/contract';
import { isApiError } from '@/api/errors';
import { useAddMember, useMemberCandidates } from '@/api/queries';
import { Avatar } from '@/design-system/avatar';
import { Badge, RoleBadge, SpecialtyTag } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Input } from '@/design-system/field';
import { EmptyState, ErrorState, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { otherProjectsLabel, staffingAction } from './staffing';

/**
 * Staffing picker (contract 0.8.0 `memberCandidates`, purpose `team`): eligible developers and trainees with their
 * specialty and a count of other open project assignments. People with other assignments can be added only with
 * `canShareStaff` (the manager/CEO), as a confirmed shared assignment; others see "Manager approval required".
 * Team Leads are assigned through the separate lead control, never here.
 */
export function AddMemberDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project }) {
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim(), 250);
  const candidates = useMemberCandidates(project.id, q, open, 'team');
  const add = useAddMember(project.id);
  const catalog = useCatalog();
  const [pending, setPending] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const approvalHintId = useId();
  const items = candidates.data?.items ?? [];
  const needsApproval = !project.canShareStaff && items.some((c) => c.activeProjectCount > 0);

  const onAdd = (c: Candidate) => {
    setPending(c.id);
    add.mutate(
      { userId: c.id, expectedVersion: project.version },
      {
        onSuccess: () => {
          toast.success(
            c.activeProjectCount > 0 ? `${c.name} added as a shared assignment` : `${c.name} added to ${project.name}`,
            c.activeProjectCount > 0 ? `They keep their ${otherProjectsLabel(c.activeProjectCount)}.` : undefined,
          );
          setConfirming(null);
          // The added person leaves the list; keep keyboard focus inside the dialog.
          searchRef.current?.focus();
        },
        onError: (error) => {
          setConfirming(null);
          // Staffing and lead conflicts carry their own explanation; the candidate list is refetched by the hook.
          if (isApiError(error, 'conflict') && (error.code === 'STAFFING_APPROVAL_REQUIRED' || error.code === 'USE_LEAD_ASSIGNMENT')) toast.fromError(error);
          else if (isApiError(error, 'conflict') && error.code === 'STALE_VERSION') toast.error('Project changed by someone else', 'The latest version is loaded. Try adding them again.');
          else toast.fromError(error, 'Member not added');
          searchRef.current?.focus();
        },
        onSettled: () => setPending(null),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setQuery(''); setConfirming(null); } }}>
      <DialogContent
        title="Add member"
        description={`Developers and trainees you can add to ${project.name}. Team Leads are assigned from the project overview.`}
        className="max-w-xl"
      >
        <div className="flex flex-col gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <label htmlFor="member-search" className="sr-only">Search people</label>
            <Input ref={searchRef} id="member-search" value={query} maxLength={100} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name…" className="pl-9" autoFocus />
          </div>
          {candidates.isPending ? (
            <div className="flex flex-col gap-2" role="status" aria-label="Loading people"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
          ) : candidates.isError ? (
            <ErrorState compact error={candidates.error} onRetry={() => void candidates.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState compact title="No one to add">{q ? 'No eligible people match your search.' : 'Everyone eligible is already a member.'}</EmptyState>
          ) : (
            <ul className="-mx-1 flex flex-col divide-y divide-border" aria-label="Eligible people">
              {items.map((c) => (
                <CandidateRow
                  key={c.id}
                  candidate={c}
                  project={project}
                  busy={pending !== null}
                  loading={pending === c.id}
                  confirming={confirming === c.id}
                  approvalHintId={approvalHintId}
                  onAdd={() => (staffingAction(project, c, catalog.canBeAssignee(c.role)) === 'share' ? setConfirming(c.id) : onAdd(c))}
                  onConfirm={() => onAdd(c)}
                  onCancel={() => setConfirming(null)}
                />
              ))}
            </ul>
          )}
          {needsApproval ? (
            <p id={approvalHintId} className="flex items-start gap-2 rounded-md bg-surface-2 px-3 py-2 text-sm text-muted">
              <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              People already on other projects can only be added by the project manager, who confirms the shared assignment. Ask the manager to add them.
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CandidateRow({
  candidate: c,
  project,
  busy,
  loading,
  confirming,
  approvalHintId,
  onAdd,
  onConfirm,
  onCancel,
}: {
  candidate: Candidate;
  project: Project;
  busy: boolean;
  loading: boolean;
  confirming: boolean;
  approvalHintId: string;
  onAdd: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const catalog = useCatalog();
  const takesWork = catalog.canBeAssignee(c.role);
  const action = staffingAction(project, c, takesWork);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const returnToAdd = useRef(false);
  useEffect(() => {
    // Focus moves into the inline confirmation, and back to Add only when the user cancels it (after a
    // successful add the row leaves the list and the dialog keeps focus on the search field).
    if (confirming) confirmRef.current?.focus();
    else if (returnToAdd.current) addRef.current?.focus();
    returnToAdd.current = false;
  }, [confirming]);

  return (
    <li className="flex flex-col gap-2 px-1 py-2.5">
      <div className="flex items-center gap-3">
        <Avatar name={c.name} id={c.id} decorative />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{c.name}</div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <RoleBadge role={c.role} />
            <SpecialtyTag specialty={c.specialty} />
            {!takesWork ? (
              <span className="text-xs text-muted">Reports bugs only · never assigned work</span>
            ) : (
              <Badge tone={c.activeProjectCount > 0 ? 'warning' : 'neutral'}>
                <span className="sr-only">Assignments: </span>
                {otherProjectsLabel(c.activeProjectCount)}
              </Badge>
            )}
          </div>
        </div>
        {action === 'approval' ? (
          <span className="flex shrink-0 items-center gap-1 text-right text-xs font-medium text-muted" aria-describedby={approvalHintId}>
            <Lock className="size-3.5" aria-hidden="true" /> Manager approval required
          </span>
        ) : confirming ? null : (
          <Button ref={addRef} size="sm" loading={loading} disabled={busy} onClick={onAdd} aria-label={`Add ${c.name}`}>
            Add
          </Button>
        )}
      </div>
      {confirming ? (
        <div role="group" aria-label={`Confirm shared assignment for ${c.name}`} className="flex flex-col gap-2 rounded-md border border-border bg-surface-2 px-3 py-2.5 sm:ml-10">
          <p className="flex items-start gap-2 text-sm">
            <Share2 className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
            <span>
              {c.name} is on {otherProjectsLabel(c.activeProjectCount).toLowerCase()}. Adding them shares them with {project.name}, and they keep those assignments.
            </span>
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={loading} onClick={() => { returnToAdd.current = true; onCancel(); }}>Cancel</Button>
            <Button ref={confirmRef} size="sm" variant="primary" loading={loading} onClick={onConfirm}>Confirm shared assignment</Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
