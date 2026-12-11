import Requests from '../../../screens/admin/Requests';
import ToolPage from '../../../screens/dashboard/ToolPage';

export default function Page() {
  return <ToolPage eyebrow="Leave & work from home" title="Team requests"><Requests /></ToolPage>;
}
