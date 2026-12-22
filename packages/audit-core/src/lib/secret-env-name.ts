/**
 * Does an environment-variable name look like it holds a credential?
 *
 * The first pass is a word match (KEY, TOKEN, SECRET, PASSWORD, PASS).
 * That alone reads switches and settings as credentials:
 * `ENABLE_TOKEN_PASSTHROUGH` is a boolean, `GITHUB_TOKEN_SOURCE` names
 * where a token comes from, `MAX_TOKENS` is a model limit, `CACHE_KEY`
 * is a lookup key. The second pass removes names whose shape says
 * "setting about a credential" or "not that kind of key/token".
 *
 * Deliberately NOT removed: `*_PATH` and `*_FILE`. `PRIVATE_KEY_PATH`
 * still means a long-lived key exists on disk.
 */
const SECRET_WORD_RE = /KEY|TOKEN|SECRET|PASSWORD|PASS\b/

/** Starts like a switch: ENABLE_X, USE_X, ALLOW_X … */
const SWITCH_PREFIX_RE = /^(?:ENABLE|ENABLED|DISABLE|DISABLED|USE|ALLOW|REQUIRE|SKIP|IS|HAS|NO|WITH|WITHOUT|SHOULD|FORCE)_/

/** Ends like a property of a credential rather than the credential. */
const SETTING_SUFFIX_RE =
  /_(?:SOURCE|URL|URI|ENDPOINT|HEADER|HEADER_NAME|NAME|TYPE|PREFIX|TTL|EXPIRY|EXPIRATION|EXPIRES|EXPIRES_IN|LIFETIME|TIMEOUT|LENGTH|SIZE|ALGORITHM|ALG|ISSUER|AUDIENCE|SCOPES?|LIMIT|COUNT|BUDGET|ENABLED|DISABLED|PASSTHROUGH|REQUIRED)$/

/** Model-token counts and data keys: the word matches, the meaning does not. */
const OTHER_MEANING_RE =
  /(?:^|_)(?:MAX|MIN|NUM|TOTAL|INPUT|OUTPUT|CONTEXT|COMPLETION|PROMPT)_(?:\w+_)?TOKENS?$|(?:^|_)TOKENS_PER_\w+$|(?:^|_)(?:CACHE|PARTITION|SORT|PRIMARY|HASH|ROW|RANGE|IDEMPOTENCY|DEDUPE?)_KEY$/

export function looksLikeSecretEnvName(name: string): boolean {
  if (!SECRET_WORD_RE.test(name)) return false
  if (SWITCH_PREFIX_RE.test(name)) return false
  if (SETTING_SUFFIX_RE.test(name)) return false
  if (OTHER_MEANING_RE.test(name)) return false
  return true
}
