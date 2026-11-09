import RequireUser from '../../../../components/RequireUser';
import Users from '../../../../screens/admin/Users';

export default function Page() { return <RequireUser admin><Users /></RequireUser>; }
