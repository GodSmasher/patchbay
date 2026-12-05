import { one, query } from './db'
import type { Plan } from './plans'

/**
 * Billing through Polar (polar.sh), a merchant of record: Polar is the
 * seller towards the customer, so it charges and remits sales tax and VAT.
 *
 * Each price is its own Polar product. We only map product ids to plans and
 * mirror what Polar says about the customer. Our account id is the customer's
 * `external_id` at Polar, so no Polar id is needed to find a customer.
 *
 * Env: POLAR_ACCESS_TOKEN, POLAR_WEBHOOK_SECRET,
 *      POLAR_SERVER ("sandbox" while testing; anything else = production),
 *      POLAR_PRODUCT_SINGLE_MONTHLY ($29.99/mo), POLAR_PRODUCT_SINGLE_YEARLY ($299/yr),
 *      POLAR_PRODUCT_SINGLE_FOUNDING ($149/yr, founding members only),
 *      POLAR_PRODUCT_TEAM_MONTHLY ($149/mo, optional until team ships).
 */

const API_VERSION = '2026-10'

function apiBase(): string {
  // POLAR_API_URL exists for local tests against a stand-in server.
  if (process.env.POLAR_API_URL) return process.env.POLAR_API_URL.replace(/\/$/, '')
  return process.env.POLAR_SERVER === 'sandbox' ? 'https://sandbox-api.polar.sh/v1' : 'https://api.polar.sh/v1'
}

export function billingConfigured(): boolean {
  return Boolean(process.env.POLAR_ACCESS_TOKEN && process.env.POLAR_PRODUCT_SINGLE_MONTHLY && process.env.POLAR_PRODUCT_SINGLE_YEARLY)
}

class PolarError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function polar<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const token = process.env.POLAR_ACCESS_TOKEN
  if (!token) throw new Error('POLAR_ACCESS_TOKEN is not set')
  const res = await fetch(`${apiBase()}${path}`, {
    method: init?.method ?? 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      'polar-version': API_VERSION,
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  })
  if (!res.ok) throw new PolarError(res.status, `polar ${init?.method ?? 'GET'} ${path} → ${res.status}`)
  return (await res.json()) as T
}

export type Interval = 'month' | 'year'

/** Which product a checkout uses. Founding members get the founding product on yearly. */
export function productFor(interval: Interval, founding: boolean): { productId: string; founding: boolean } | null {
  const foundingProduct = process.env.POLAR_PRODUCT_SINGLE_FOUNDING
  if (interval === 'year' && founding && foundingProduct) return { productId: foundingProduct, founding: true }
  const id = interval === 'year' ? process.env.POLAR_PRODUCT_SINGLE_YEARLY : process.env.POLAR_PRODUCT_SINGLE_MONTHLY
  return id ? { productId: id, founding: false } : null
}

export function planForProduct(productId: string | undefined | null): Plan | null {
  if (!productId) return null
  const single = [process.env.POLAR_PRODUCT_SINGLE_MONTHLY, process.env.POLAR_PRODUCT_SINGLE_YEARLY, process.env.POLAR_PRODUCT_SINGLE_FOUNDING]
  if (single.includes(productId)) return 'single'
  if (productId === process.env.POLAR_PRODUCT_TEAM_MONTHLY) return 'team'
  return null
}

/** Starts a checkout on Polar's page and returns its URL. */
export async function createCheckout(
  account: { id: string; email: string },
  product: { productId: string; founding: boolean },
  successUrl: string,
): Promise<string> {
  const checkout = await polar<{ url?: string }>('/checkouts/', {
    method: 'POST',
    body: {
      products: [product.productId],
      external_customer_id: account.id,
      customer_email: account.email,
      success_url: successUrl,
      // The founding price is already the discount.
      allow_discount_codes: !product.founding,
      metadata: { accountId: account.id, founding: product.founding ? 'true' : 'false' },
    },
  })
  if (!checkout.url) throw new Error('polar returned no checkout url')
  return checkout.url
}

/** A signed-in link into Polar's customer portal (invoices, payment method, cancel). */
export async function portalUrl(accountId: string, returnUrl: string): Promise<string> {
  const session = await polar<{ customer_portal_url?: string }>('/customer-sessions/', {
    method: 'POST',
    body: { external_customer_id: accountId, return_url: returnUrl },
  })
  if (!session.customer_portal_url) throw new Error('polar returned no portal url')
  return session.customer_portal_url
}

interface CustomerState {
  id: string
  active_subscriptions?: Array<{ id: string; status: string; product_id: string }>
}

/** The plan Polar's view of the customer entitles them to. Pure, for tests. */
export function planFromState(state: CustomerState): { plan: Plan; subscriptionId: string | null; status: string } {
  for (const sub of state.active_subscriptions ?? []) {
    const plan = planForProduct(sub.product_id)
    if (plan) return { plan, subscriptionId: sub.id, status: sub.status }
  }
  return { plan: 'free', subscriptionId: null, status: 'none' }
}

/**
 * Mirrors Polar's current view of a customer onto the account. We never
 * trust a webhook payload for this: events can arrive twice or out of
 * order, so we always ask Polar what is true now.
 *
 * An active or trialing subscription keeps the plan; anything else drops the
 * account back to free. Endpoints and history are kept, so resubscribing or
 * a recovered payment picks up where it stopped.
 *
 * Accounts Polar does not know (404) are left alone — that is how a plan
 * granted by hand through /api/admin/plan survives.
 */
export type SyncResult = { result: 'synced'; plan: Plan } | { result: 'unknown-customer' | 'unknown-account' }

export async function syncAccount(accountId: string): Promise<SyncResult> {
  const account = await one<{ id: string }>('select id from accounts where id = $1', [accountId])
  if (!account) return { result: 'unknown-account' }
  let state: CustomerState
  try {
    state = await polar<CustomerState>(`/customers/external/${encodeURIComponent(accountId)}/state`)
  } catch (e) {
    if (e instanceof PolarError && e.status === 404) return { result: 'unknown-customer' }
    throw e
  }
  const { plan, subscriptionId, status } = planFromState(state)
  await query(
    `update accounts set plan = $2, polar_customer_id = $3, polar_subscription_id = $4, polar_status = $5 where id = $1`,
    [account.id, plan, state.id, subscriptionId, status],
  )
  return { result: 'synced', plan }
}

/** True the first time we see this webhook id. Polar reuses the id on retries. */
export async function firstDelivery(id: string, type: string): Promise<boolean> {
  const row = await one('insert into billing_events (id, type) values ($1, $2) on conflict (id) do nothing returning id', [id, type])
  return row !== null
}

export async function forgetDelivery(id: string): Promise<void> {
  await query('delete from billing_events where id = $1', [id])
}
