/**
 * Env-var name patterns for well-known upstream services. Used by SECRET-002
 * to tell "the server uses a static credential to authenticate ITS CLIENTS"
 * (what SECRET-002 is meant to flag) from "the server uses a static
 * credential to CALL AN UPSTREAM API" (common, usually correct, not
 * SECRET-002's concern).
 *
 * Added 2026-12-01 after the methodology risk-matrix audit flagged
 * SECRET-002 as the highest-FP-cost source-tier check. Pattern list
 * covers the services most commonly wrapped by MCP servers today:
 * code hosts, databases, SaaS, cloud providers, model providers.
 *
 * Conservative by design: the check only downgrades when EVERY env var
 * on the list matches an upstream pattern. A mixed set (upstream +
 * unknown-pattern) still fires at the regular severity and surfaces the
 * unknown-pattern names explicitly so the operator can judge.
 */
export const UPSTREAM_SERVICE_PATTERNS: RegExp[] = [
  // Code hosts
  /^(GH|GITHUB)_/,
  /^GITLAB_/,
  /^BITBUCKET_/,

  // Model providers
  /^(OPENAI|ANTHROPIC|COHERE|MISTRAL|TOGETHER|REPLICATE)_/,
  /^(GOOGLE|GEMINI|VERTEX)_/,

  // Cloud providers
  /^AWS_/,
  /^(GCP|GCLOUD)_/,
  /^(AZURE|MS)_/,
  /^CLOUDFLARE_/,
  /^VERCEL_/,
  /^NETLIFY_/,
  /^RENDER_/,
  /^FLY_/,

  // Databases + data stores
  /^(DATABASE|DB)_/,
  /^(POSTGRES|POSTGRESQL|PGSQL|PG)_/,
  /^MYSQL_/,
  /^(REDIS|KV|UPSTASH)_/,
  /^(MONGO|MONGODB)_/,
  /^SUPABASE_/,
  /^PLANETSCALE_/,
  /^NEON_/,
  /^(TURBO|TURSO)_/,

  // Payments
  /^STRIPE_/,
  /^PADDLE_/,
  /^LEMON_/,
  /^POLAR_/,

  // Comms
  /^TWILIO_/,
  /^SENDGRID_/,
  /^(POSTMARK|MAILGUN)_/,
  /^RESEND_/,
  /^SLACK_/,
  /^DISCORD_/,

  // Productivity / SaaS
  /^LINEAR_/,
  /^NOTION_/,
  /^(ATLASSIAN|JIRA|CONFLUENCE)_/,
  /^ASANA_/,
  /^(HUBSPOT|SALESFORCE)_/,
  /^ZENDESK_/,
  /^INTERCOM_/,
  /^SHOPIFY_/,

  // Analytics / monitoring
  /^(SENTRY|DATADOG|NEWRELIC|HONEYCOMB)_/,
  /^(POSTHOG|MIXPANEL|AMPLITUDE|SEGMENT)_/,

  // Package registries
  /^(NPM|PYPI|CARGO)_/,

  // Common CI/CD
  /^(CIRCLE|CIRCLECI|TRAVIS|BUILDKITE)_/,

  // Model context / agents infrastructure
  /^(MCP|PATCHBAY|LANGCHAIN|LLAMAINDEX)_/,
]

/**
 * True when the env var's name starts with a prefix that matches a
 * well-known upstream service. Case-sensitive on the prefix (envs are
 * conventionally SHOUTCASE).
 */
export function isLikelyUpstreamEnvVar(name: string): boolean {
  return UPSTREAM_SERVICE_PATTERNS.some((re) => re.test(name))
}
