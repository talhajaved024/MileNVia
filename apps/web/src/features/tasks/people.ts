import { useMemo } from 'react';
import type { Member } from '@/api/contract';
import { flattenPages, useMembers } from '@/api/queries';

/** id -> member lookup for a project. Task/Comment DTOs carry only ids (see HR-0004). */
export function useMemberMap(projectId: string | undefined) {
  const members = useMembers(projectId ?? '');
  const enabled = Boolean(projectId);
  const map = useMemo(() => new Map<string, Member>(flattenPages(members.data).map((m) => [m.id, m])), [members.data]);
  return enabled ? { map, query: members } : { map: new Map<string, Member>(), query: null };
}
