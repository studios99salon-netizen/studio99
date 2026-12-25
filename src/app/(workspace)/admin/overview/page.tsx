import RequireUser from '../../../../components/RequireUser';
import OwnerOverview from '../../../../screens/admin/OwnerOverview';

export default function Page() {
  return <RequireUser admin><OwnerOverview /></RequireUser>;
}
