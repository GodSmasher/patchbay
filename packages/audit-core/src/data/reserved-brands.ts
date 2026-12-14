/**
 * Reserved brand registry for IMPERSONATION-002.
 *
 * Each entry is a brand that a third-party MCP server might try to pass
 * itself off as (OpenAI, GitHub, Slack, ...). The check fires only when
 * BOTH hold:
 *
 *   1. serverInfo.name contains the brand `name` as a standalone word
 *      (exact match after tokenisation; no edit distance, no prefix
 *      fuzzing — that was the FP source on the retired leaderboard),
 *      AND
 *      either the name EQUALS the brand exactly (case-insensitive,
 *      after trimming decorators), or the name carries an official
 *      claim ("official", "verified", "by {brand}", "{brand} inc").
 *   2. The server host is NOT any of the brand's `apexDomains` or a
 *      subdomain thereof.
 *
 * Edit this file to add or remove a brand. Keep the list conservative:
 * every entry is a potential FP source. Only add a brand whose name is
 * distinctive enough that an exact-token match is not ambiguous with
 * unrelated English words. ("slack" is borderline; included because the
 * context ("Official Slack MCP") makes the intent clear. "cloud",
 * "api", "data" would be too ambiguous and are deliberately absent.)
 */
export interface ReservedBrand {
  /** Canonical name, lowercased, as a single token (no spaces). */
  name: string
  /**
   * Alternative spellings or sub-brand names to match on the same
   * registry entry. Each must also be a single lowercase token.
   */
  aliases?: string[]
  /**
   * Apex domains the brand owns. A server whose host is one of these,
   * or a subdomain of one, is NOT impersonating — it IS the brand.
   */
  apexDomains: string[]
}

export const RESERVED_BRANDS: ReservedBrand[] = [
  { name: 'anthropic', apexDomains: ['anthropic.com', 'claude.ai', 'claude.com'] },
  { name: 'openai', aliases: ['chatgpt'], apexDomains: ['openai.com', 'chatgpt.com'] },
  {
    name: 'google',
    aliases: ['gmail', 'gdrive'],
    apexDomains: ['google.com', 'googleapis.com', 'gstatic.com', 'youtube.com'],
  },
  { name: 'github', apexDomains: ['github.com', 'githubusercontent.com', 'githubapp.com'] },
  { name: 'slack', apexDomains: ['slack.com', 'slack-edge.com'] },
  { name: 'atlassian', aliases: ['jira', 'confluence'], apexDomains: ['atlassian.com', 'atlassian.net'] },
  { name: 'notion', apexDomains: ['notion.so', 'notion.com'] },
  { name: 'shopify', apexDomains: ['shopify.com', 'shopify.dev', 'myshopify.com'] },
  { name: 'stripe', apexDomains: ['stripe.com'] },
  { name: 'microsoft', aliases: ['azure'], apexDomains: ['microsoft.com', 'microsoftonline.com', 'azure.com', 'office.com'] },
  { name: 'linear', apexDomains: ['linear.app'] },
  { name: 'figma', apexDomains: ['figma.com'] },
  { name: 'vercel', apexDomains: ['vercel.com', 'vercel.app'] },
  { name: 'supabase', apexDomains: ['supabase.com', 'supabase.co'] },
  { name: 'hubspot', apexDomains: ['hubspot.com'] },
  { name: 'aws', aliases: ['amazon'], apexDomains: ['amazon.com', 'aws.amazon.com', 'amazonaws.com'] },
  { name: 'cloudflare', apexDomains: ['cloudflare.com'] },
  { name: 'discord', apexDomains: ['discord.com'] },
  { name: 'twilio', apexDomains: ['twilio.com'] },
  { name: 'sendgrid', apexDomains: ['sendgrid.com'] },
  { name: 'resend', apexDomains: ['resend.com'] },
  { name: 'linkedin', apexDomains: ['linkedin.com'] },
  { name: 'salesforce', apexDomains: ['salesforce.com', 'force.com'] },
  { name: 'okta', apexDomains: ['okta.com'] },
  { name: 'auth0', apexDomains: ['auth0.com'] },
  { name: 'cloudinary', apexDomains: ['cloudinary.com'] },
  { name: 'mongodb', apexDomains: ['mongodb.com'] },
  { name: 'postgres', aliases: ['postgresql'], apexDomains: ['postgresql.org', 'postgres.app'] },
  { name: 'docker', apexDomains: ['docker.com', 'docker.io'] },
  { name: 'kubernetes', apexDomains: ['kubernetes.io'] },
  { name: 'neon', apexDomains: ['neon.com', 'neon.tech'] },
  { name: 'nebius', apexDomains: ['nebius.com'] },
  { name: 'asana', apexDomains: ['asana.com'] },
  { name: 'airtable', apexDomains: ['airtable.com'] },
  { name: 'zapier', apexDomains: ['zapier.com'] },
  { name: 'intercom', apexDomains: ['intercom.com', 'intercom.io'] },
  { name: 'segment', apexDomains: ['segment.com'] },
  { name: 'mixpanel', apexDomains: ['mixpanel.com'] },
  { name: 'amplitude', apexDomains: ['amplitude.com'] },
  { name: 'datadog', apexDomains: ['datadoghq.com'] },
  { name: 'pagerduty', apexDomains: ['pagerduty.com'] },
  { name: 'sentry', apexDomains: ['sentry.io'] },
  { name: 'cursor', apexDomains: ['cursor.com', 'cursor.sh'] },
  { name: 'replit', apexDomains: ['replit.com'] },
  { name: 'netlify', apexDomains: ['netlify.com', 'netlify.app'] },
  { name: 'heroku', apexDomains: ['heroku.com', 'herokuapp.com'] },
  { name: 'digitalocean', apexDomains: ['digitalocean.com'] },
  { name: 'zoom', apexDomains: ['zoom.us', 'zoom.com'] },
  { name: 'calendly', apexDomains: ['calendly.com'] },
  { name: 'dropbox', apexDomains: ['dropbox.com'] },
  { name: 'box', apexDomains: ['box.com'] },
  { name: 'trello', apexDomains: ['trello.com'] },
  { name: 'monday', apexDomains: ['monday.com'] },
  { name: 'clickup', apexDomains: ['clickup.com'] },
  { name: 'typeform', apexDomains: ['typeform.com'] },
  { name: 'mailchimp', apexDomains: ['mailchimp.com'] },
  { name: 'postmark', apexDomains: ['postmarkapp.com'] },
  { name: 'mailgun', apexDomains: ['mailgun.com'] },
  { name: 'twitch', apexDomains: ['twitch.tv'] },
  { name: 'reddit', apexDomains: ['reddit.com'] },
  { name: 'spotify', apexDomains: ['spotify.com'] },
  { name: 'paypal', apexDomains: ['paypal.com'] },
  { name: 'square', apexDomains: ['squareup.com', 'square.com'] },
  { name: 'plaid', apexDomains: ['plaid.com'] },
  { name: 'ramp', apexDomains: ['ramp.com'] },
  { name: 'brex', apexDomains: ['brex.com'] },
  { name: 'mercury', apexDomains: ['mercury.com'] },
  { name: 'gitlab', apexDomains: ['gitlab.com'] },
  { name: 'bitbucket', apexDomains: ['bitbucket.org'] },
  { name: 'jenkins', apexDomains: ['jenkins.io'] },
  { name: 'circleci', apexDomains: ['circleci.com'] },
  { name: 'terraform', aliases: ['hashicorp'], apexDomains: ['hashicorp.com', 'terraform.io'] },
  { name: 'redis', apexDomains: ['redis.io', 'redis.com'] },
  { name: 'elastic', apexDomains: ['elastic.co'] },
  { name: 'snowflake', apexDomains: ['snowflake.com'] },
  { name: 'databricks', apexDomains: ['databricks.com'] },
  { name: 'tableau', apexDomains: ['tableau.com'] },
]
