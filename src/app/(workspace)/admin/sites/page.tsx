import RequireUser from '../../../../components/RequireUser';
import Sites from '../../../../screens/admin/Sites';

export default function Page() { return <RequireUser admin><Sites /></RequireUser>; }
