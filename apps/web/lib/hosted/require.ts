import { redirect } from 'next/navigation'
import { loadDashboard, type Dashboard, type EndpointDashboard } from './dashboard'

/** For pages: the dashboard, or a redirect to sign-in. */
export async function requireDashboard(): Promise<Dashboard> {
  const d = await loadDashboard()
  if (!d) redirect('/app/login')
  return d
}

/** For the sub-pages: additionally needs a monitored endpoint. */
export async function requireEndpoint(): Promise<EndpointDashboard> {
  const d = await requireDashboard()
  if (!d.endpoint) redirect('/app')
  return d as EndpointDashboard
}
