import { AlertTriangle, Search, UserRoundCheck } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Candidate, Project } from '@/api/contract';
import { isApiError } from '@/api/errors';
import { useAssignLead, useMemberCandidates } from '@/api/queries';
import { Avatar } from '@/design-system/avatar';
import { Badge, SpecialtyTag } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Input } from '@/design-system/field';
import { EmptyState, ErrorState, Skeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { otherProjectsLabel } from './staffing';

type LeadChoice = { kind: 'assign'; candidate: Candidate } | { kind: 'clear' };

/**
 * Assign, replace or clear the project's Team Lead (contract 0.8.0: `memberCandidates?purpose=lead`, then
 * `editProject {expectedVersion, teamLeadId}`). Shown only with the server's `canAssignLead`. Replacing removes the
 * outgoing lead from the roster, so it is confirmed first; their open work blocks it with 409 REASSIGN_FIRST.
 */
export function TeamLeadDialog({ open, onOpenChange, project, currentLeadName }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; currentLeadName?: string }) {
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim(), 250);
  const candidates = useMemberCandidates(project.id, q, open, 'lead');
  const assign = useAssignLead(project.id);
  const [pick, setPick] = useState<LeadChoice | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const hasLead = project.teamLeadId !== null;
  const leadName = currentLeadName ?? 'The current lead';
  const items = candidates.data?.items ?? [];

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) { setQuery(''); setPick(null); setBlocked(null); }
  };

  const commit = (next: LeadChoice) => {
    setBlocked(null);
    assign.mutate(
      { expectedVersion: project.version, teamLeadId: next.kind === 'clear' ? null : next.candidate.id },
      {
        onSuccess: () => {
          toast.success(next.kind === 'clear' ? 'Team Lead removed' : `${next.candidate.name} is now Team Lead`, hasLead ? `${leadName} no longer has access through this project.` : undefined);
          close(false);
        },
        onError: (error) => {
          setPick(null);
          if (isApiError(error, 'conflict') && error.code === 'REASSIGN_FIRST') {
            setBlocked(`${leadName} still has open tasks or reviews, or a running timer, in this project. Reassign that work, then change the Team Lead.`);
          } else if (isApiError(error, 'conflict') && error.code === 'STALE_VERSION') {
            toast.error('Project changed by someone else', 'The latest version is loaded. Choose the Team Lead again.');
          } else {
            toast.fromError(error, 'Team Lead not changed');
          }
          searchRef.current?.focus();
        },
      },
    );
  };

  const choose = (next: LeadChoice) => (hasLead ? setPick(next) : commit(next));

  const confirmTitle = pick?.kind === 'clear' ? 'Remove the Team Lead?' : pick ? `Make ${pick.candidate.name} Team Lead?` : '';

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={hasLead ? 'Change Team Lead' : 'Assign Team Lead'}
        description={`The Team Lead runs sprints, plans and assigns work and reviews it in ${project.name}. They join the roster automatically.`}
        className="max-w-xl"
        footer={
          pick ? (
            <>
              <Button disabled={assign.isPending} onClick={() => setPick(null)}>Back</Button>
              <Button variant={pick.kind === 'clear' ? 'danger' : 'primary'} loading={assign.isPending} onClick={() => commit(pick)} autoFocus>
                {pick.kind === 'clear' ? 'Remove Team Lead' : 'Replace Team Lead'}
              </Button>
            </>
          ) : hasLead ? (
            <Button variant="ghost" className="mr-auto text-danger" disabled={assign.isPending} onClick={() => setPick({ kind: 'clear' })}>Remove Team Lead</Button>
          ) : undefined
        }
      >
        {pick ? (
          <div role="group" aria-label={confirmTitle} className="flex flex-col gap-2">
            <p className="font-medium">{confirmTitle}</p>
            <p className="text-sm text-muted">
              {leadName} will be removed from this project's roster and lose access through it. Their past work and history are kept.
              {pick.kind === 'clear' ? ' The project shows the Team Lead as Unassigned until you choose a new one.' : ''}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {blocked ? (
              <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {blocked}
              </p>
            ) : null}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
              <label htmlFor="lead-search" className="sr-only">Search Team Leads</label>
              <Input ref={searchRef} id="lead-search" value={query} maxLength={100} onChange={(e) => setQuery(e.target.value)} placeholder="Search Team Leads…" className="pl-9" autoFocus />
            </div>
            {candidates.isPending ? (
              <div className="flex flex-col gap-2" role="status" aria-label="Loading Team Leads"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
            ) : candidates.isError ? (
              <ErrorState compact error={candidates.error} onRetry={() => void candidates.refetch()} />
            ) : items.length === 0 ? (
              <EmptyState compact title="No Team Leads found">{q ? 'No Team Lead matches your search.' : 'There are no active Team Leads. An administrator can invite one or change a person’s role.'}</EmptyState>
            ) : (
              <ul className="-mx-1 flex flex-col divide-y divide-border" aria-label="Team Leads">
                {items.map((c) => {
                  const current = c.id === project.teamLeadId;
                  return (
                    <li key={c.id} className="flex items-center gap-3 px-1 py-2.5">
                      <Avatar name={c.name} id={c.id} decorative />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{c.name}</div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <SpecialtyTag specialty={c.specialty} />
                          <Badge tone={c.activeProjectCount > 0 ? 'warning' : 'neutral'}>
                            <span className="sr-only">Leads: </span>
                            {otherProjectsLabel(c.activeProjectCount)}
                          </Badge>
                        </div>
                      </div>
                      {current ? (
                        <Badge tone="info"><UserRoundCheck aria-hidden="true" /> Current lead</Badge>
                      ) : (
                        <Button size="sm" disabled={assign.isPending} loading={assign.isPending && !hasLead} onClick={() => choose({ kind: 'assign', candidate: c })} aria-label={`${hasLead ? 'Make' : 'Assign'} ${c.name} Team Lead`}>
                          {hasLead ? 'Replace' : 'Assign'}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
