import RequireUser from '../../../../components/RequireUser';
import Employees from '../../../../screens/admin/Employees';

export default function Page() { return <RequireUser admin><Employees section="codes" /></RequireUser>; }
