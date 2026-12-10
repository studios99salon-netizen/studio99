'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, type Site } from '../../api';
import Dialog from '../../components/Dialog';
import { ListSkeleton } from '../../components/Skeleton';
import Icon from '../../components/Icon';
import CalendarCard from './CalendarCard';
import RulesCard from './RulesCard';
import { AttendanceStartCard, PayRulesCard } from './PayRulesCard';

const TIMEZONES: string[] = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];

export default function Sites() {
  const { data, error: loadError, mutate } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const { data: settings, error: settingsError, mutate: refreshSettings } = useSWR<{ timezone: string }, Error>('/api/admin/settings');
  const [form, setForm] = useState({ name: '', lat: '', lng: '', radiusM: '150' });
  const [timezone, setTimezone] = useState('');
  const timezoneEdited = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [pending, setPending] = useState<'add' | 'remove' | 'rename' | 'timezone' | null>(null);
  const pendingRef = useRef(false);
  const [removing, setRemoving] = useState<Site | null>(null);
  const [renaming, setRenaming] = useState<{ site: Site; name: string } | null>(null);
  useEffect(() => { if (settings && !timezoneEdited.current) setTimezone(settings.timezone); }, [settings]);

  const useMyLocation = () => {
    if (locating) return;
    setError(null);
    if (!navigator.geolocation) { setError('This device cannot share its location. Enter the coordinates instead.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition((position) => {
      setForm((previous) => ({ ...previous, lat: position.coords.latitude.toFixed(6), lng: position.coords.longitude.toFixed(6) }));
      setLocating(false);
    }, () => { setError('Could not get your location. Allow location access or enter the coordinates.'); setLocating(false); }, { enableHighAccuracy: true, timeout: 30_000 });
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (pendingRef.current) return;
    pendingRef.current = true; setPending('add'); setError(null); setNotice(null);
    try {
      await api('/api/admin/sites', { method: 'POST', body: JSON.stringify({ name: form.name, lat: Number(form.lat), lng: Number(form.lng), radiusM: Number(form.radiusM) }) });
      setForm({ name: '', lat: '', lng: '', radiusM: '150' });
      setNotice('Location added.');
      await mutate();
    } catch (err) { setError((err as ApiError).message); }
    finally { pendingRef.current = false; setPending(null); }
  };

  const remove = async () => {
    if (!removing || pendingRef.current) return;
    pendingRef.current = true; setPending('remove'); setError(null); setNotice(null);
    try {
      await api(`/api/admin/sites/${removing.id}`, { method: 'DELETE' });
      setNotice(`${removing.name} removed.`); setRemoving(null);
      await mutate();
    } catch (err) { setError((err as ApiError).message); }
    finally { pendingRef.current = false; setPending(null); }
  };

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renaming || pendingRef.current) return;
    pendingRef.current = true; setPending('rename'); setError(null); setNotice(null);
    try {
      await api(`/api/admin/sites/${renaming.site.id}`, { method: 'PATCH', body: JSON.stringify({ name: renaming.name }) });
      setNotice(`Renamed to ${renaming.name.trim()}.`); setRenaming(null);
      await mutate();
    } catch (err) { setError((err as ApiError).message); }
    finally { pendingRef.current = false; setPending(null); }
  };

  const saveTimezone = async (event: FormEvent) => {
    event.preventDefault();
    if (!settings || !timezone || pendingRef.current) return;
    pendingRef.current = true; setPending('timezone'); setError(null); setNotice(null);
    try {
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ timezone }) });
      timezoneEdited.current = false;
      await refreshSettings((current) => (current ? { ...current, timezone } : current), { revalidate: false });
      setNotice('Timezone saved.');
    } catch (err) { setError((err as ApiError).message); }
    finally { pendingRef.current = false; setPending(null); }
  };

  return <div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && !removing && !renaming && <p className="error" role="alert">{error}</p>}
    <p className="page-intro">People can check in within the allowed distance of a work location.</p>
    <div className="admin-columns"><div className="branch-settings"><section className="work-locations"><h2>Work locations</h2>
      {loadError && <div className="error" role="alert">{loadError.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
      {!data && !loadError && <ListSkeleton rows={3} label="Loading locations" />}
      {data && <ul className="list">{data.sites.map((site) => <li key={site.id} className="person"><span className="history-icon"><Icon name="pin" size={20} /></span><div className="grow"><div>{site.name}</div><div className="muted small">{site.lat.toFixed(5)}, {site.lng.toFixed(5)}<br />Within {site.radiusM} m</div></div><button className="link" disabled={!!pending} onClick={() => { setError(null); setRenaming({ site, name: site.name }); }}>Rename</button><button className="link danger" disabled={!!pending} onClick={() => { setError(null); setRemoving(site); }}>Remove</button></li>)}{data.sites.length === 0 && <li className="muted">No locations yet. Add one so people can check in.</li>}</ul>}
      </section>
      <form className="card" onSubmit={saveTimezone}><h2>Timezone</h2><p className="muted small">Sets when a new attendance day starts.</p>{settingsError ? <div className="error" role="alert">{settingsError.message}<button type="button" className="link" onClick={() => void refreshSettings()}>Try again</button></div> : <><label>Attendance timezone<select required disabled={!settings || !!pending} value={timezone} onChange={(e) => { timezoneEdited.current = true; setTimezone(e.target.value); }}><option value="" disabled>Loading timezone…</option>{timezone && !TIMEZONES.includes(timezone) && <option value={timezone}>{timezone}</option>}{TIMEZONES.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select></label><button className="btn secondary" disabled={!settings || !timezone || !!pending}>{pending === 'timezone' ? 'Saving…' : 'Save timezone'}</button></>}</form>
      <AttendanceStartCard />
      <RulesCard />
      <PayRulesCard />
      <CalendarCard />
    </div><form className="card" onSubmit={add}><h2>Add a location</h2><label>Name<input required autoComplete="off" placeholder="Chikkajala" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /><span className="small">A short name. It appears beside every employee; the location is set by the coordinates below.</span></label><div className="coordinate-fields"><label>Latitude<input type="number" step="any" min={-90} max={90} required inputMode="decimal" placeholder="12.9716" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} /></label><label>Longitude<input type="number" step="any" min={-180} max={180} required inputMode="decimal" placeholder="77.5946" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} /></label></div><button type="button" className="btn secondary" disabled={locating || !!pending} onClick={useMyLocation}><Icon name="pin" size={18} />{locating ? 'Finding your location…' : 'Use my current location'}</button><label>Allowed distance (metres)<input type="number" min={20} max={5000} required value={form.radiusM} onChange={(e) => setForm({ ...form, radiusM: e.target.value })} /></label><button className="btn primary" disabled={!!pending}>{pending === 'add' ? 'Adding…' : 'Add location'}</button></form></div>
    {renaming && <Dialog label="Rename work location" onClose={() => { setRenaming(null); setError(null); }} dismissible={!pending}><form className="dialog-form" onSubmit={rename}><div className="section-heading"><h2>Rename location</h2><button type="button" className="icon-button" disabled={!!pending} onClick={() => { setRenaming(null); setError(null); }} aria-label="Cancel renaming"><Icon name="close" /></button></div><label>Name<input autoFocus required maxLength={120} autoComplete="off" value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} /><span className="small">A short name, like the area. It appears beside every employee whose home branch this is.</span></label>{error && <p className="error" role="alert">{error}</p>}<button className="btn primary" disabled={!!pending || !renaming.name.trim()}>{pending === 'rename' ? 'Saving…' : 'Save name'}</button></form></Dialog>}
    {removing && <Dialog label="Remove work location" onClose={() => { setRemoving(null); setError(null); }} dismissible={!pending}><div className="dialog-form"><div className="section-heading"><h2>Remove location?</h2><button autoFocus className="icon-button" disabled={!!pending} onClick={() => { setRemoving(null); setError(null); }} aria-label="Cancel location removal"><Icon name="close" /></button></div><p>{removing.name}</p><p className="muted">People will no longer be able to check in here. Existing attendance records will remain. Anyone whose home branch this is will have no branch, so only admins will see them until you set a new one in People.</p>{error && <p className="error" role="alert">{error}</p>}<button className="btn danger" disabled={!!pending} onClick={() => void remove()}>{pending === 'remove' ? 'Removing…' : 'Remove location'}</button></div></Dialog>}
  </div>;
}
