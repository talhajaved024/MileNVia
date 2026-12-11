import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectNoAxeViolations } from '@/test/axe';
import { RUNNING_BUILD, UpdateBanner, useAppUpdate } from './app-update';

function Harness({ running = 'build-a', onReload = () => {} }: { running?: string; onReload?: () => void }) {
  const build = useAppUpdate({ running, everyMs: 60_000, enabled: true });
  return <UpdateBanner build={build} onReload={onReload} />;
}

function serve(...answers: (() => Response | Promise<Response>)[]) {
  let i = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe('/version.json');
    expect(init?.cache).toBe('no-store');
    const answer = answers[Math.min(i++, answers.length - 1)];
    if (!answer) throw new Error('no answer configured');
    return answer();
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const build = (id: string) => () => new Response(JSON.stringify({ build: id }), { status: 200, headers: { 'content-type': 'application/json' } });
const banner = () => screen.queryByText('mile&via was updated.');

afterEach(() => vi.unstubAllGlobals());

describe('app update banner', () => {
  it('the build id is compiled in', () => {
    expect(typeof RUNNING_BUILD).toBe('string');
    expect(RUNNING_BUILD.length).toBeGreaterThan(0);
  });

  it('stays hidden while the server serves the running build, and on errors', async () => {
    const fetchMock = serve(build('build-a'), () => new Response('not found', { status: 404 }), () => { throw new TypeError('offline'); }, () => new Response('<html>', { status: 200 }));
    render(<Harness />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    for (let n = 2; n <= 4; n++) {
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(n));
    }
    expect(banner()).toBeNull();
  });

  it('announces a new deployment found when the tab becomes visible, reloads on request (axe clean)', async () => {
    const onReload = vi.fn();
    serve(build('build-a'), build('build-b'));
    render(<Harness onReload={onReload} />);
    await act(async () => { await Promise.resolve(); });
    expect(banner()).toBeNull();
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByText('mile&via was updated.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('You stay signed in');
    await expectNoAxeViolations(document.body);
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('Later hides it until an even newer build is deployed; the timer keeps checking', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      serve(build('build-b'), build('build-b'), build('build-c'));
      render(<Harness />);
      expect(await screen.findByText('mile&via was updated.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Later' }));
      expect(banner()).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(banner()).toBeNull(); // same build-b: still dismissed
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(await screen.findByText('mile&via was updated.')).toBeInTheDocument(); // build-c
    } finally {
      vi.useRealTimers();
    }
  });
});
