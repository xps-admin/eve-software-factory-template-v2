# EVE PWA release and shared-signup handoff

Recorded November 25, 2026 (America/New_York; deployment timestamps are November 26 UTC). Friendly URL and mobile/PWA presentation are released and independently verified. Shared Google/Neon signup remains outstanding and disabled.

## Live service

| Surface | URL |
| --- | --- |
| Canonical EVE Factory Chat | https://eve.xtremeavatar.com |
| Login | https://eve.xtremeavatar.com/login |
| PWA manifest | https://eve.xtremeavatar.com/manifest.webmanifest |
| Railway service origin | https://librechat-production-729eeb0a.up.railway.app |
| Separate EVE/Foreman Vercel controller | https://eve-software-factory-template-v2.vercel.app |

The frontend is LibreChat on Railway. The Vercel URL is the separate factory controller. This handoff does not change either runtime.

## Released revision and verification

- Runtime source: [9ed2704fbdaa002ed550141668133845451126c5](https://github.com/xps-admin/eve-software-factory-template-v2/commit/9ed2704fbdaa002ed550141668133845451126c5).
- Exact ten-file runtime bundle SHA-256: `226decb6b94375048f38ce035ce7c97f1b0a9d5d0497fc491bdac4676c7e47ca`.
- Pinned image: `ghcr.io/librechat-ai/librechat@sha256:4a3967a47031c1fdba8302a6a341be7671101e40b617f7934ba25aac69fcea2b`.
- Source gates: full `pnpm validate` passed 4,417 tests across 51 files, with two existing optional skips; types and discovery were clean. Guardian independently passed all 77 focused policy/native-ACL/mobile/bootstrap tests.
- Root verified all 11 public acceptance paths, signed-in chat at 390 x 844, and the drawer containing all nine account-persisted agent favorites. Guardian independently verified login and readable button contrast.
- EVE branding, manifest, native icons and mobile safe areas are present. The native service worker policy was preserved apart from the manifest precache revision. Physical phone installation and an active controlling service worker were not verified.

The release operator used the owner's authenticated native UI to change Foreman's `allowSelf` to false while retaining exactly eight specialists and the other configuration fields. Strict team and private-access checks were retained.

| Deployment receipt | Observed result |
| --- | --- |
| `07341c2f-24ab-44ab-b805-eac758b08d80` | Successful opt-in repair: only Foreman's unexpected public viewer grant was audited and revoked. |
| `015a7615-e20f-4bf6-9197-ab8cd8147d38` | Final deployment SUCCESS after clearing the repair opt-in; strict registration found nine agents, 18 private owner grants and eight specialists, with no repair records. |

These runtime outcomes were supplied by the release operator and independent Guardian. The deployed source remains `9ed2704`; a later documentation commit is not a runtime release.

Sanitized local receipts on JARVIS: `%TEMP%\eve-owner-team-commit-receipt.json`, `%TEMP%\eve-owner-team-full-gate-passed.json`, and `%TEMP%\eve-owner-team-frozen-20261126.json`. The source manifest SHA-256 is `64d2c0ab000dbcc0a42cc6310b96277e3961b2b9ef084a69909a917921d25f40`. Runtime configuration and recovery details are in [the LibreChat deployment guide](../deploy/librechat/README.md).

## Shared Google/Neon signup: pending

The separate main-site work is [XTREME-SYSTEMS/xtreme-avatar-clean draft PR 5](https://github.com/XTREME-SYSTEMS/xtreme-avatar-clean/pull/5), inspected at `380f654b7d12ad02b3fd46920319c36d5ba9a7f9`. Its owner is handling the main site; no changes to that repository or Neon project are included here.

Neon project `delicate-scene-98135330`, main branch `br-divine-hall-bcgshvxl`, has a shared Google provider configured. Its OAuth server is disabled. The main site's managed authentication adapter is not an OIDC issuer, and a working shared authorization/consent flow has not been verified. EVE's canonical origin was absent from Neon's trusted origins at readback. Google client and organization setup remain deferred in the main site's [Google rollout handoff](https://github.com/XTREME-SYSTEMS/xtreme-avatar-clean/blob/380f654b7d12ad02b3fd46920319c36d5ba9a7f9/docs/GOOGLE_INTERNAL_ROLLOUT.md).

Pinned LibreChat's native public-client OIDC/PKCE result is offline contract compatibility only; live Neon-to-EVE login was not tested. This does not establish a working callback, account link or usable issuer. The required EVE callback is:

`https://eve.xtremeavatar.com/oauth/openid/callback`

## Resume requirements and acceptance

1. Complete the main site's intended Google identity and shared OIDC issuer/consent setup through its existing workstream; verify discovery and the actual authorization flow before configuring EVE.
2. Register the appropriate public client and exact EVE callback, with supported PKCE, the reviewed exact trusted origin and tenant/domain policy. Use existing secret-management channels; do not place credentials in documentation.
3. Explicitly plan and verify the existing local owner's identity linkage. Matching email does not automatically link the account. Preserve the owner's database ID, history, private grants and working recovery access.
4. Provision new Google/Neon accounts deliberately within their tenant scope. Signup must not automatically grant Jeremy's nine private agents, team membership, owner permissions or factory MCP authority.
5. Before enabling signup, independently test real login/callback/logout/relogin, denied or wrong-tenant access, owner history preservation, new-user isolation and rejection of unauthorized factory MCP access. Keep signup disabled while any required result is unknown.

The completed PWA/domain release is independent of this pending authentication integration. Do not re-enable the one-time privacy repair or recreate public grants as part of signup.
