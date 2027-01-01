import DealDashboard from "@/components/deal-dashboard";
import DashboardRefresh from "@/components/dashboard-refresh";
import { loadDashboard } from "@/lib/dashboard-store";

export const dynamic = "force-dynamic";

export default async function Home() {
  const data = await loadDashboard();
  return (
    <>
      <DashboardRefresh />
      <DealDashboard deals={data.deals} latestScan={data.latestScan} sourceHealth={data.sourceHealth} />
    </>
  );
}
