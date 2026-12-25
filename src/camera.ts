import { iosMode } from './phone-app';

/** Shared by the camera screens: a readable reason when the front camera cannot start. */
export function cameraErrorMessage(err: unknown): string {
  const name = (err as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return iosMode()
      ? 'Camera access is blocked. Close Studio99 completely, open it again and tap Allow when your iPhone asks. Still blocked? In Settings → Apps → Safari → Camera, choose Ask.'
      : 'Camera access is blocked. Allow camera for this app in your phone settings (App info → Permissions), then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No front camera was found on this device.';
  if (name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.';
  return 'Could not start the camera.';
}

export const faceCheckFailedMessage = () => (iosMode()
  ? 'The face check can’t run on this iPhone. Close Studio99 completely and open it again. Still not working? Update iOS in Settings → General → Software Update.'
  : 'The face check can’t run on this phone. Update “Android System WebView” from the Play Store, then try again.');
