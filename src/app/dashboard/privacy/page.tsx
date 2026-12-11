import Privacy from '../../../screens/Privacy';
import ToolPage from '../../../screens/dashboard/ToolPage';

export default function Page() {
  return <ToolPage eyebrow="Data & permissions" title="Privacy & consent"><Privacy hideHeader /></ToolPage>;
}
