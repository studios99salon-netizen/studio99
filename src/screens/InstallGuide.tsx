'use client';

import { useLayoutEffect, useState } from 'react';
import Icon from '../components/Icon';
import Wordmark from '../components/Wordmark';
import { describeIphone, installSteps, wrongDeviceSteps } from '../install-steps';
import { isWrongDevice } from '../phone-app';
import '../generated.css';

/**
 * What an iPhone's browser shows at iphone.salon99.studio and at the sign-in page, in place of the code box: how to
 * install Studio99 first (AppGate explains why). iOS gives a page no way to install itself, so the steps are the
 * person's to do. Anything but an iPhone is told to use one.
 */
export default function InstallGuide({ onOwner }: { onOwner?: () => void }) {
  const [{ title, steps, device }] = useState(() => {
    const ua = navigator.userAgent;
    return isWrongDevice() ? { ...wrongDeviceSteps(ua), device: '' }
      : { title: 'Add Studio99 to your Home Screen', steps: installSteps(ua), device: /iPhone/.test(ua) ? describeIphone(ua, window.screen) : '' };
  });
  // Set before the first paint by theme-script.ts; it keeps the page white and must go when the guide does.
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-install', '');
    return () => document.documentElement.removeAttribute('data-install');
  }, []);
  return <main className="sign-in install-guide">
    <div className="sign-in-top"><Wordmark />{onOwner && <button type="button" className="text-button" onClick={onOwner}>Owner sign in</button>}</div>
    <h1>{title}</h1>
    {device && <p className="install-device">Steps for {device}</p>}
    <ol>
      {steps.map((step) => <li key={step.title}>
        {step.icon === 'app' ? <img className="install-icon" src="/apple-touch-icon-180x180.png" alt="" width={44} height={44} />
          : <span className="install-icon" aria-hidden><Icon name={step.icon} size={26} /></span>}
        <div><h2>{step.title}</h2><p>{step.hint}</p></div>
      </li>)}
    </ol>
  </main>;
}
