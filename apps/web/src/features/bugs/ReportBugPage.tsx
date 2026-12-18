import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, FileText, ImageIcon, Paperclip, ShieldAlert, Upload, X } from 'lucide-react';
import { type ClipboardEvent as ReactClipboardEvent, type DragEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { forgetBugProject, isLostMembership, useReportBug } from '@/api/bugs';
import { newIdempotencyKey } from '@/api/client';
import type { BugReportFields } from '@/api/contract';
import { type LookupLimits, useCatalog } from '@/api/lookups';
import { describeError, isApiError } from '@/api/errors';
import { useIdentity } from '@/auth/session';
import { Button } from '@/design-system/button';
import { ConfirmDialog } from '@/design-system/dialog';
import { Field, Input, Textarea } from '@/design-system/field';
import { announce } from '@/design-system/live-region';
import { PageHeader, Panel } from '@/design-system/page';
import { Skeleton } from '@/design-system/states';
import { cn } from '@/lib/cn';
import { bugReportLabel, ProjectSwitcher, ProjectUnavailable, type ReportedState, useBugProject } from './BugsPages';
import { acceptOf, type Evidence, type EvidenceRules, formatBytes, hasControlCharacters, looksLikeCode, prepareEvidence, sizeLimitCopy, snippetEvidence, snippetName, typesCopy } from './evidence';

/*
 * Report a bug (contract 0.20.0, `reportBug`). One multipart request carries the feature, title, description and at
 * most one evidence file; the server creates the backlog bug and its evidence atomically, so nothing is uploaded or
 * created separately here.
 *
 * Idempotency: every draft revision has its own key. Submitting the same unchanged draft again (after a lost answer)
 * reuses it, so the server replays the first result instead of filing a duplicate; any edit to a field or the
 * evidence starts a new key.
 */

type Draft = { feature: string; title: string; steps: string; expected: string; actual: string };
type TextField = keyof Draft;
type Errors = Partial<Record<TextField | 'description' | 'file' | 'form', string>>;
const EMPTY: Draft = { feature: '', title: '', steps: '', expected: '', actual: '' };

const codePoints = (s: string) => [...s].length;

/** The description the server stores, with the steps, expected and actual results as labelled sections. */
export function composeDescription(d: Pick<Draft, 'steps' | 'expected' | 'actual'>): string {
  return [
    ['Steps to reproduce', d.steps],
    ['Expected result', d.expected],
    ['Actual result', d.actual],
  ]
    .map(([label, value]) => [label, (value ?? '').trim()] as const)
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}:\n${value}`)
    .join('\n\n');
}

type TextLimits = Pick<LookupLimits, 'bugFeature' | 'bugTitle' | 'bugDescription'>;

/** Client checks mirroring the server's, with the catalog's limits (trimmed, code points, single lines, no control characters). */
export function validateDraft(d: Draft, limits: TextLimits): Errors {
  const errors: Errors = {};
  const single = (value: string, label: string, max: number): string | undefined => {
    const v = value.trim();
    if (!v) return `Enter the ${label}.`;
    if (codePoints(v) > max) return `Use at most ${max} characters (now ${codePoints(v)}).`;
    if (/[\r\n]/.test(v) || hasControlCharacters(v)) return 'Use a single line of plain text.';
    return undefined;
  };
  const feature = single(d.feature, 'feature or screen', limits.bugFeature);
  const title = single(d.title, 'title', limits.bugTitle);
  if (feature) errors.feature = feature;
  if (title) errors.title = title;
  if (!d.actual.trim()) errors.actual = 'Describe what happened.';
  const description = composeDescription(d);
  if (codePoints(description) > limits.bugDescription) errors.description = `The description is ${codePoints(description).toLocaleString('en-US')} characters. Shorten it to ${limits.bugDescription.toLocaleString('en-US')}, or attach long logs as a file.`;
  else if (hasControlCharacters(description)) errors.description = 'The description contains control characters. Paste it again as plain text.';
  return errors;
}

/** Leave guard for an unsent draft: in-app navigation asks first, closing the tab warns. */
function useLeaveGuard(dirty: boolean) {
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirtyRef.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
  return { blocker, release: () => { dirtyRef.current = false; } };
}

/** Maps a failed submission to where the person can act on it. Nothing is ever resubmitted automatically. */
function submissionError(error: unknown, rules: EvidenceRules): Errors & { ambiguous?: boolean } {
  if (!isApiError(error)) return { form: describeError(error).message };
  if (error.code === 'INVALID_FILE') {
    return error.kind === 'too_large'
      ? { file: `The attachment is too large after processing. ${sizeLimitCopy(rules)}` }
      : { file: `The attachment was not accepted. ${typesCopy(rules)} Screenshots must be single-frame images of at most 16.7 megapixels; text must be UTF-8.` };
  }
  if (error.code === 'STORAGE_LIMIT') return { file: 'Attachment storage is full. Remove the attachment to send the report without it, or ask an administrator to free space.' };
  if (error.code === 'INVALID_MULTIPART') return { form: 'Some values were not accepted. Check that the feature and title are single lines and every required field is filled in.' };
  if (error.code === 'KEY_REUSED') return { form: 'This draft changed after an earlier attempt. Submit again to send the current version.' };
  if (error.kind === 'rate_limited') return { form: `Too many submissions or uploads right now. Wait ${error.retryAfterSeconds ?? 60} seconds, then submit again.` };
  if (error.kind === 'network' || error.kind === 'server' || error.kind === 'busy' || error.kind === 'invalid_response') {
    return {
      ambiguous: true,
      form: 'The server did not confirm the report. Your draft is kept. Submitting it again unchanged is safe: if the first attempt arrived, it is not filed twice.',
    };
  }
  return { form: describeError(error).message };
}

export function ReportBugPage() {
  const { projectId = '' } = useParams();
  const { projects, list, project, absent } = useBugProject(projectId);
  const queryClient = useQueryClient();
  const { id: userId, name: userName } = useIdentity();
  const report = useReportBug(projectId);
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [ambiguous, setAmbiguous] = useState(false);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const [lost, setLost] = useState(false);
  const [offer, setOffer] = useState<{ field: TextField; text: string } | null>(null);
  const keyRef = useRef(newIdempotencyKey());
  // Synchronous guard: a double click or Enter during submit can never send a second request.
  const inflight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const refs = { feature: useRef<HTMLInputElement>(null), title: useRef<HTMLInputElement>(null), actual: useRef<HTMLTextAreaElement>(null), steps: useRef<HTMLTextAreaElement>(null), expected: useRef<HTMLTextAreaElement>(null) };
  const pending = report.isPending;
  const dirty = Object.values(draft).some((v) => v.trim() !== '') || evidence !== null;
  const { blocker, release } = useLeaveGuard(dirty && !lost);
  // Types, sizes and text limits from the database catalog (contract 0.21.0); the server stays authoritative.
  const { lookups, limits } = useCatalog();
  const rules = useMemo<EvidenceRules>(() => ({ types: lookups.bugEvidenceTypes, minBytes: limits.bugFileMinBytes, maxBytes: limits.bugFileMaxBytes }), [lookups.bugEvidenceTypes, limits]);
  const snippet = snippetName(rules);

  useEffect(() => {
    if (absent) forgetBugProject(queryClient, userId, projectId);
  }, [absent, queryClient, userId, projectId]);
  useEffect(() => {
    if (waitUntil === null) return;
    const t = setTimeout(() => setWaitUntil(null), Math.max(0, waitUntil - Date.now()));
    return () => clearTimeout(t);
  }, [waitUntil]);

  /** Any change to the content starts a new draft revision (new idempotency key). */
  const revise = () => {
    keyRef.current = newIdempotencyKey();
    setAmbiguous(false);
  };
  const setField = (field: TextField, value: string) => {
    if (pending) return;
    setDraft((d) => ({ ...d, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined, ...(field === 'steps' || field === 'expected' || field === 'actual' ? { description: undefined } : {}), form: undefined }));
    revise();
  };
  const setFile = (next: Evidence | null) => {
    setEvidence(next);
    setErrors((e) => ({ ...e, file: undefined, form: undefined }));
    setOffer(null);
    revise();
  };
  const attach = async (file: File) => {
    const result = await prepareEvidence(file, rules);
    if (result.ok) setFile(result.evidence);
    else setErrors((e) => ({ ...e, file: result.error }));
  };

  // Screenshots pasted anywhere on the page (Ctrl+V / Cmd+V) become the evidence.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (pending || lost) return;
      const file = e.clipboardData?.files[0];
      if (!file) return;
      e.preventDefault();
      void attach(file);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  });

  /** Long pasted code or logs in a description field: offer to attach them as snippet.txt instead. */
  const onTextPaste = (field: TextField) => (e: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData.files.length) return; // handled by the page-level listener
    const text = e.clipboardData.getData('text/plain');
    if (snippet && looksLikeCode(text)) setOffer({ field, text });
  };
  const acceptOffer = () => {
    if (!offer) return;
    const result = snippetEvidence(offer.text, rules);
    if (!result.ok) return setErrors((e) => ({ ...e, file: result.error }));
    setDraft((d) => ({ ...d, [offer.field]: d[offer.field].replace(offer.text, '').replace(/\n{3,}/g, '\n\n').trim() }));
    setFile(result.evidence);
    announce(`The pasted text is attached as ${snippet}`);
  };

  const submit = () => {
    if (inflight.current || pending || waitUntil !== null) return;
    const found = validateDraft(draft, limits);
    setErrors(found);
    const firstInvalid = (['feature', 'title', 'steps', 'expected', 'actual'] as const).find((k) => found[k]);
    if (firstInvalid || found.description) {
      (firstInvalid ? refs[firstInvalid] : refs.actual).current?.focus();
      return;
    }
    const fields: BugReportFields = { feature: draft.feature.trim(), title: draft.title.trim(), description: composeDescription(draft) };
    inflight.current = true;
    report.mutate(
      { fields, file: evidence?.file ?? null, idempotencyKey: keyRef.current },
      {
        onSuccess: (saved) => {
          release();
          announce(`${bugReportLabel(project, saved)} reported`);
          navigate(`/bugs/${projectId}`, { state: { reported: saved } satisfies ReportedState });
        },
        onError: (error) => {
          if (isLostMembership(error)) {
            release();
            setLost(true);
            return;
          }
          if (isApiError(error, 'rate_limited')) setWaitUntil(Date.now() + (error.retryAfterSeconds ?? 60) * 1000);
          if (isApiError(error) && error.code === 'KEY_REUSED') revise();
          const mapped = submissionError(error, rules);
          setAmbiguous(Boolean(mapped.ambiguous));
          setErrors({ file: mapped.file, form: mapped.form });
          requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[data-submit-error]')?.focus());
        },
        onSettled: () => {
          inflight.current = false;
        },
      },
    );
  };

  if (absent || lost) return <ProjectUnavailable />;
  const descriptionLength = codePoints(composeDescription(draft));

  return (
    <>
      <PageHeader
        title="Report a bug"
        description={project ? <>In <span className="font-mono">{project.key}</span> · {project.name}</> : projects.isPending ? <Skeleton className="h-4 w-40" /> : null}
        actions={<ProjectSwitcher list={list} current={projectId} suffix="/new" />}
      />
      <form
        ref={formRef}
        noValidate
        aria-label="Bug report"
        className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 md:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {errors.form ? (
          <div role="alert" tabIndex={-1} data-submit-error className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2.5 text-sm text-danger focus:outline-none">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{errors.form}</span>
          </div>
        ) : errors.file ? <span tabIndex={-1} data-submit-error className="sr-only">The attachment needs attention.</span> : null}
        {/* Locked while sending: the draft cannot change under an in-flight request. */}
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-4">
          <Panel title="What is wrong">
            <div className="flex flex-col gap-4 p-4">
              <Field label="Feature or screen" required error={errors.feature} hint="The part of the app where it happens, for example “Checkout” or “Sign-in page”.">
                {(p) => <Input {...p} ref={refs.feature} name="feature" autoComplete="off" value={draft.feature} onChange={(e) => setField('feature', e.target.value)} autoFocus />}
              </Field>
              <Field label="Title" required error={errors.title} hint="A one-line summary of the problem.">
                {(p) => <Input {...p} ref={refs.title} name="title" autoComplete="off" value={draft.title} onChange={(e) => setField('title', e.target.value)} />}
              </Field>
              {/* Contract 0.22.0: the server assigns the submitter; the list then shows whoever the team hands it to. */}
              <p className="text-sm text-muted"><span className="font-medium text-ink">Assignee: {userName}.</span> A new report is assigned to you. The project team can hand it to a developer, and your report list shows who has it.</p>
            </div>
          </Panel>

          <Panel title="Details">
            <div className="flex flex-col gap-4 p-4">
              <Field label="Steps to reproduce" error={errors.steps} hint="What you did, one step per line.">
                {(p) => <Textarea {...p} ref={refs.steps} name="steps" rows={4} placeholder={'1. Open …\n2. Select …\n3. …'} value={draft.steps} onChange={(e) => setField('steps', e.target.value)} onPaste={onTextPaste('steps')} />}
              </Field>
              <Field label="Expected result" error={errors.expected} hint="What should have happened.">
                {(p) => <Textarea {...p} ref={refs.expected} name="expected" rows={2} value={draft.expected} onChange={(e) => setField('expected', e.target.value)} onPaste={onTextPaste('expected')} />}
              </Field>
              <Field label="Actual result" required error={errors.actual ?? errors.description} hint={`What happened instead, including any error message. The three fields together can hold ${limits.bugDescription.toLocaleString('en-US')} characters (${descriptionLength.toLocaleString('en-US')} used).`}>
                {(p) => <Textarea {...p} ref={refs.actual} name="actual" rows={4} value={draft.actual} onChange={(e) => setField('actual', e.target.value)} onPaste={onTextPaste('actual')} />}
              </Field>
              {offer ? (
                <div role="group" aria-label="Pasted text" className="flex flex-col gap-2 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-sm sm:flex-row sm:items-center">
                  <p className="min-w-0 flex-1">That looks like code or a log. Attach it as <span className="font-mono">{snippet}</span> instead of keeping it in the text?{evidence ? ' This replaces the current attachment.' : ''}</p>
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setOffer(null)}>Keep in text</Button>
                    <Button size="sm" onClick={acceptOffer}><Paperclip aria-hidden="true" /> Attach as {snippet}</Button>
                  </div>
                </div>
              ) : null}
            </div>
          </Panel>

          <Panel title="Evidence (optional)">
            <div className="p-4">
              <EvidenceField evidence={evidence} error={errors.file} disabled={pending} onAttach={(f) => void attach(f)} onError={(message) => setErrors((e) => ({ ...e, file: message }))} rules={rules} onSnippet={(text) => { const r = snippetEvidence(text, rules); if (r.ok) setFile(r.evidence); else setErrors((e) => ({ ...e, file: r.error })); }} onRemove={() => setFile(null)} />
            </div>
          </Panel>
        </fieldset>

        {ambiguous ? <p className="text-sm text-muted">Submitting again sends the same draft and cannot create a duplicate.</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button asChild variant="ghost"><Link to={`/bugs/${projectId}`}>Cancel</Link></Button>
          <Button type="submit" variant="primary" loading={pending} disabled={waitUntil !== null}>{pending ? 'Sending report…' : ambiguous ? 'Submit again' : 'Submit report'}</Button>
        </div>
      </form>
      {blocker.state === 'blocked' ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && blocker.reset()}
          title="Discard this bug report?"
          description="Your draft is only kept on this page. Leaving discards it."
          confirmLabel="Discard and leave"
          onConfirm={() => blocker.proceed()}
        />
      ) : null}
    </>
  );
}

/** One optional file: browse, drop or paste (a screenshot, or text that becomes snippet.txt); preview, replace, remove. */
function EvidenceField({ evidence, error, disabled, rules, onAttach, onError, onSnippet, onRemove }: { evidence: Evidence | null; error?: string; disabled: boolean; rules: EvidenceRules; onAttach: (file: File) => void; onError: (message: string) => void; onSnippet: (text: string) => void; onRemove: () => void }) {
  const accepted = rules.types.map((t) => t.label).join(', ');
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const browse = () => input.current?.click();

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const files = [...e.dataTransfer.files];
    if (files.length > 1) return onError(`Attach one file only. ${typesCopy(rules)}`);
    if (files[0]) onAttach(files[0]);
  };
  // Text pasted while the drop area has focus becomes snippet.txt (files are handled by the page-level listener).
  const onPaste = (e: ReactClipboardEvent) => {
    if (disabled || e.clipboardData.files.length) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    onSnippet(text);
  };

  const warning: ReactNode = (
    <span className="flex items-start gap-1.5">
      <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>Before attaching, crop or blur passwords, tokens, personal data and customer information. One {accepted} file of at most {formatBytes(rules.maxBytes)}.</span>
    </span>
  );

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={input}
        type="file"
        accept={acceptOf(rules)}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // the same file can be chosen again after removing it
          if (file) onAttach(file);
        }}
      />
      {evidence ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3 sm:flex-row sm:items-start">
          {evidence.kind === 'image' ? (
            <ImagePreview file={evidence.file} />
          ) : (
            <pre aria-label={`Preview of ${evidence.file.name}`} className="max-h-48 w-full overflow-auto rounded-md border border-border bg-surface p-2 font-mono text-xs sm:w-72">{evidence.excerpt}</pre>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <p className="flex items-center gap-2 text-sm font-medium">
              {evidence.kind === 'image' ? <ImageIcon className="size-4 text-muted" aria-hidden="true" /> : <FileText className="size-4 text-muted" aria-hidden="true" />}
              {evidence.file.name} <span className="font-normal text-muted">· {formatBytes(evidence.file.size)}</span>
            </p>
            <p className="text-xs text-muted">Screenshots are re-saved by the server without their original metadata.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={disabled} onClick={browse}><Upload aria-hidden="true" /> Replace</Button>
              <Button size="sm" variant="ghost" disabled={disabled} onClick={onRemove} aria-label="Remove attachment"><X aria-hidden="true" /> Remove</Button>
            </div>
          </div>
        </div>
      ) : (
        <div
          role="group"
          aria-label="Attach evidence"
          aria-describedby={error ? `${errorId} ${hintId}` : hintId}
          tabIndex={disabled ? -1 : 0}
          onPaste={onPaste}
          onDragOver={(e) => { e.preventDefault(); if (!disabled) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'flex flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors transition-base focus-visible:border-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/25',
            dragging ? 'border-accent bg-accent-soft/50' : error ? 'border-danger' : 'border-control',
          )}
        >
          <Paperclip className="size-5 text-muted" aria-hidden="true" />
          <p className="text-sm">Drop a {accepted} file here, or paste it (Ctrl+V).</p>
          <Button size="sm" disabled={disabled} onClick={browse}>Choose file…</Button>
        </div>
      )}
      {error ? <p id={errorId} role="alert" className="text-sm text-danger">{error}</p> : null}
      <p id={hintId} className="text-xs text-muted">{warning}</p>
    </div>
  );
}

/** Screenshot preview through an object URL, revoked when the image is replaced, removed or the page unmounts. */
function ImagePreview({ file }: { file: File }) {
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (img.current) img.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={img} alt="Preview of the attached screenshot" className="max-h-48 w-full rounded-md border border-border bg-surface object-contain sm:w-56" />;
}
