import { expect, it, vi } from 'vitest';
import { analyzeFace } from '../src/face-engine';

const { detect } = vi.hoisted(() => ({ detect: vi.fn() }));
vi.mock('@vladmandic/human', () => ({
  Human: class {
    async load() {}
    detect(...args) { return detect(...args); }
  },
}));

it('processes both turns serially and enables both live checks for the final frame and daily punches', async () => {
  let finish;
  detect.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockImplementation(async frame => ({ face: [frame] }));
  const scan = { cancel: false };
  const first = analyzeFace('left', false, scan);
  const second = analyzeFace('right', false, scan);
  const front = analyzeFace('front', true, scan);
  await vi.waitFor(() => expect(finish).toBeDefined());
  expect(detect).toHaveBeenCalledTimes(1);
  finish({ face: ['left'] });
  expect(await Promise.all([first, second, front])).toEqual([['left'], ['right'], ['front']]);
  await analyzeFace('out', true, { cancel: false });
  expect(detect.mock.calls.map(([frame, { face }]) => [frame, face.liveness.enabled, face.antispoof.enabled]))
    .toEqual([['left', false, false], ['right', false, false], ['front', true, true], ['out', true, true]]);
});

it('drops cancelled work and recovers after a failed inference', async () => {
  detect.mockClear().mockRejectedValueOnce(new Error('camera interrupted'));
  await expect(analyzeFace('old', false, { cancel: false })).rejects.toThrow('camera interrupted');
  expect(await analyzeFace('discard', false, { cancel: true })).toEqual([]);
  detect.mockResolvedValueOnce({ face: ['new'] });
  expect(await analyzeFace('retry', true, { cancel: false })).toEqual(['new']);
  expect(detect).toHaveBeenCalledTimes(2);
});
