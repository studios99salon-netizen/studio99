'use client';

import { useState } from 'react';
import Icon from '../components/Icon';
import Wordmark from '../components/Wordmark';
import { installSteps } from '../install-steps';
import { iosMode } from '../phone-app';
import '../generated.css';

/**
 * What an iPhone's browser shows at iphone.salon99.studio and at the sign-in page, in place of the code box: how to install Studio99 first
 * (AppGate explains why). iOS gives a page no way to install itself, so the steps are the person's to do.
 */
export default function InstallGuide({ onOwner }: { onOwner?: () => void }) {
  const [ios] = useState(() => iosMode() !== null);
  const [steps] = useState(() => installSteps(navigator.userAgent, ios));
  return <main className="sign-in blue-page install-guide">
    <div className="sign-in-top"><Wordmark />{onOwner && <button type="button" className="text-button" onClick={onOwner}>Owner sign in</button>}</div>
    <h1>{ios ? 'Add Studio99 to your Home Screen' : 'Studio99 for iPhone'}</h1>
    <ol>
      {steps.map((step) => <li key={step.title}>
        <Icon name={step.icon} size={26} />
        <div><h2>{step.title}</h2><p>{step.hint}</p></div>
      </li>)}
    </ol>
  </main>;
}
