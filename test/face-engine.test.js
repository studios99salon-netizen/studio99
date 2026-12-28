import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { detect, made } = vi.hoisted(() => ({ detect: vi.fn(), made: [] }));
vi.mock('@vladmandic/human', () => ({
  Human: class {
    env = {};
    models = { models: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((name) => [name, { executor: {} }])) };
    constructor({ backend }) {
      this.name = backend;
      this.gl = { lost: false, isContextLost() { return this.lost; } };
      const gpgpu = { gl: this.gl, itemsToPoll: ['waiting'] };
      this.gpgpu = gpgpu;
      this.tf = { backend: () => (backend === 'webgl' ? { gpgpu } : {}), findBackendFactory: () => () => {}, removeBackend() {}, registerBackend() {} };
      made.push(this);
    }
    async load() {}
    detect(...args) { return detect(...args); }
  },
}));

let analyzeFace;
let engine;
beforeEach(async () => {
  vi.resetModules();
  made.length = 0;
  detect.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('model')));
  engine = await import('../src/face-engine');
  ({ analyzeFace } = engine);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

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
  detect.mockRejectedValueOnce(new Error('camera interrupted')).mockResolvedValue({ face: ['new'] });
  expect(await analyzeFace('discard', false, { cancel: true })).toEqual([]);
  expect(await analyzeFace('retry', true, { cancel: false })).toEqual(['new']);
  expect(made.map((human) => human.name)).toEqual(['webgl', 'cpu']);
});

it('reopens a graphics connection the phone dropped, instead of waiting for it for ever', async () => {
  detect.mockImplementationOnce(() => { made[0].gl.lost = true; return new Promise(() => {}); }).mockResolvedValue({ face: ['found'] });
  const stuck = analyzeFace('front', true, { cancel: false });
  const next = analyzeFace('left', false, { cancel: false });
  expect(await Promise.all([stuck, next])).toEqual([['found'], ['found']]);
  expect(made.map((human) => human.name)).toEqual(['webgl', 'webgl']);
  expect(made[0].gpgpu.itemsToPoll).toEqual([]);
  expect(engine.engineInfo.restarts).toBe(1);
});

it('moves to the processor when matching never answers, and gives up with an error if that fails too', async () => {
  vi.useFakeTimers();
  detect.mockImplementation(() => new Promise(() => {}));
  const result = analyzeFace('front', true, { cancel: false }).catch((error) => error.message);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await result).toBe('face matching took too long');
  expect(made.map((human) => human.name)).toEqual(['webgl', 'cpu']);
});

it('reports a failed download as a connection problem and can try again', async () => {
  fetch.mockImplementation(async () => new Response('', { status: 500 }));
  await expect(analyzeFace('front', true, { cancel: false })).rejects.toBeInstanceOf(engine.FaceFilesError);
  expect(made).toEqual([]);
  fetch.mockImplementation(async () => new Response('model'));
  detect.mockResolvedValue({ face: ['ok'] });
  expect(await analyzeFace('front', true, { cancel: false })).toEqual(['ok']);
});
