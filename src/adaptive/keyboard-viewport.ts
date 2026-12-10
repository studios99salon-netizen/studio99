type Viewport = { width: number; height: number; screenHeight: number };

const MIN_KEYBOARD_HEIGHT = 80;

export function keyboardViewport(previous: Viewport, current: Viewport, typing: boolean) {
  let fullHeight = current.height;
  if (typing) {
    const screenDelta = current.screenHeight - previous.screenHeight;
    if (screenDelta || previous.width === current.width) {
      fullHeight = Math.max(current.height, previous.height + screenDelta);
    }
  }
  return {
    resting: { ...current, height: fullHeight },
    open: typing && fullHeight - current.height >= MIN_KEYBOARD_HEIGHT,
  };
}
