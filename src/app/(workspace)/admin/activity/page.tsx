import RequireUser from '../../../../components/RequireUser';
import Activity from '../../../../screens/admin/Activity';

export default function Page() { return <RequireUser admin><Activity /></RequireUser>; }
