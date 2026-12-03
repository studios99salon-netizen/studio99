import RequireUser from '../../../../components/RequireUser';
import AppControl from '../../../../screens/admin/AppControl';

export default function Page() { return <RequireUser admin><AppControl /></RequireUser>; }
