type Viewport = { width: number; height: number };

const MIN_KEYBOARD_HEIGHT = 80;

export function keyboardViewport(previous: Viewport, current: Viewport, typing: boolean) {
  const fullHeight = typing && previous.width === current.width
    ? Math.max(previous.height, current.height)
    : current.height;
  return {
    resting: { width: current.width, height: fullHeight },
    open: typing && fullHeight - current.height >= MIN_KEYBOARD_HEIGHT,
  };
}
