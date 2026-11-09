import AttendanceAnimation from '../../../components/AttendanceAnimation';
import Icon from '../../../components/Icon';

export default function AnimationsPreview() {
  return <main className="attendance-animation-preview">
    <p className="eyebrow">Studio99 · Preview</p>
    <h1>Attendance animations</h1>
    <p className="muted">A look at the loading and saved states.</p>
    <section className="attendance-animation-preview-card">
      <span className="eyebrow">Checking attendance</span>
      <p>Checking attendance…</p>
      <AttendanceAnimation kind="loader" />
    </section>
    <section className="attendance-animation-preview-card">
      <span className="eyebrow">Attendance saved</span>
      <div className="checkin-receipt"><div><strong>Check-in saved</strong><span>Studio99 · 12 m away</span></div><AttendanceAnimation kind="approved" /></div>
      <p className="muted"><Icon name="check" size={16} /> Your attendance is recorded.</p>
    </section>
  </main>;
}
