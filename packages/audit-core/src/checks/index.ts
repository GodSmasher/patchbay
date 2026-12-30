import type { Check } from '../types'
import { audience001 } from './audience-001'
import { audience002 } from './audience-002'
import { audit001 } from './audit-001'
import { auth001 } from './auth-001'
import { cache001 } from './cache-001'
import { cors001 } from './cors-001'
import { disclosure001 } from './disclosure-001'
import { auth002 } from './auth-002'
import { auth003 } from './auth-003'
import { auth004 } from './auth-004'
import { auth005 } from './auth-005'
import { auth006 } from './auth-006'
import { auth007 } from './auth-007'
import { headers001 } from './headers-001'
import { identity001 } from './identity-001'
import { identity002 } from './identity-002'
import { impersonation002 } from './impersonation-002'
import { implicit001 } from './implicit-001'
import { iss001 } from './iss-001'
import { jwtAlg001 } from './jwt-alg-001'
import { jwtAlg002 } from './jwt-alg-002'
import { manifest001 } from './manifest-001'
import { manifest002 } from './manifest-002'
import { pkce001 } from './pkce-001'
import { pkce002 } from './pkce-002'
import { annotations001 } from './annotations-001'
import { authorityAttestation001 } from './authority-attestation-001'
import { dualResource001 } from './dual-resource-001'
import { sessionBinding001 } from './session-binding-001'
import { upstreamIdentityBypass001 } from './upstream-identity-bypass-001'
import { poisoning001 } from './poisoning-001'
import { poisoning002 } from './poisoning-002'
import { poisoning003 } from './poisoning-003'
import { uriTemplate001 } from './uritemplate-001'
import { sampling001 } from './sampling-001'
import { deprecated001 } from './deprecated-001'
import { oauthRevocation001 } from './oauth-revocation-001'
import { oauthRevocation002 } from './oauth-revocation-002'
import { sdkCve001 } from './sdk-cve-001'
import { resource001 } from './resource-001'
import { probe001 } from './probe-001'
import { redirect001 } from './redirect-001'
import { redirect002 } from './redirect-002'
import { scope001 } from './scope-001'
import { scope002 } from './scope-002'
import { secret001 } from './secret-001'
import { secret002 } from './secret-002'
import { rate001 } from './rate-001'
import { shadow001 } from './shadow-001'
import { stream001 } from './stream-001'
import { srcCoverage001 } from './src-coverage-001'
import { srcDep001 } from './src-dep-001'
import { srcDrift001 } from './src-drift-001'
import { srcGitSecret001 } from './src-git-secret-001'
import { srcShell001 } from './src-shell-001'
import { transport001 } from './transport-001'
import { transport002 } from './transport-002'

export const ALL_CHECKS: Check[] = [
  auth001,
  auth002,
  auth003,
  auth004,
  auth005,
  auth006,
  auth007,
  audience001,
  audience002,
  audit001,
  scope001,
  scope002,
  secret001,
  secret002,
  transport001,
  transport002,
  redirect001,
  redirect002,
  pkce001,
  pkce002,
  implicit001,
  manifest001,
  manifest002,
  poisoning001,
  poisoning002,
  poisoning003,
  annotations001,
  authorityAttestation001,
  dualResource001,
  sessionBinding001,
  upstreamIdentityBypass001,
  uriTemplate001,
  sampling001,
  deprecated001,
  oauthRevocation001,
  sdkCve001,
  resource001,
  headers001,
  identity001,
  identity002,
  iss001,
  probe001,
  srcShell001,
  srcDep001,
  srcGitSecret001,
  srcDrift001,
  srcCoverage001,
  jwtAlg001,
  jwtAlg002,
  shadow001,
  cors001,
  stream001,
  rate001,
  impersonation002,
  cache001,
  oauthRevocation002,
  disclosure001,
]

export {
  audience001,
  audience002,
  audit001,
  auth001, auth002, auth003, auth004, auth005, auth006, auth007,
  headers001,
  identity001,
  identity002,
  impersonation002,
  implicit001,
  iss001,
  jwtAlg001,
  jwtAlg002,
  manifest001,
  manifest002,
  pkce001,
  pkce002,
  poisoning001,
  poisoning002,
  poisoning003,
  annotations001,
  authorityAttestation001,
  dualResource001,
  sessionBinding001,
  upstreamIdentityBypass001,
  uriTemplate001,
  sampling001,
  deprecated001,
  oauthRevocation001,
  oauthRevocation002,
  sdkCve001,
  resource001,
  cache001, cors001, disclosure001, probe001, rate001, redirect001, redirect002, scope001, scope002, secret001, secret002, shadow001, srcCoverage001, srcDep001, srcDrift001, srcGitSecret001, srcShell001, stream001, transport001, transport002,
}
