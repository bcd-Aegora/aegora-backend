# Auth0 email claims for pending invites

The API binds an email invite to a signed-in user only when the **access token** carries a
verified email. Without it, an invited person signs in and sees no workspace, because the
pending membership row is never linked to their subject.

## Why the access token and not the ID token

`accessTokenClaimsFromPayload` reads claims from the token the API verifies on every request,
which is the access token. The ID token is consumed by the console and never reaches the API.
`docs/SECURITY.md` states the same rule: `email` is trusted only with `email_verified: true`.

Both claim names must be plain, un-namespaced (`email`, `email_verified`). A namespaced claim
such as `https://aegora/email` is not read.

## The Action

Auth0 Dashboard → **Actions** → **Library** → _Build Custom_ (Login / Post Login), then add it to
the **Login** flow.

```js
exports.onExecutePostLogin = async (event, api) => {
  if (!event.authorization) return;
  api.accessToken.setCustomClaim('email', event.user.email);
  api.accessToken.setCustomClaim(
    'email_verified',
    event.user.email_verified === true,
  );
};
```

`event.authorization` is set only when the request names an audience, so a token for the API
always carries the claims and a token for another audience does not.

## Verify

1. Sign in, then read the access token claims. `email` is present and `email_verified` is the
   boolean `true`.

   ```bash
   node -e 'const t=process.argv[1].split(".")[1];console.log(JSON.parse(Buffer.from(t,"base64url")))' <access_token>
   ```

2. Sign out and back in, because the old token carries no claims.
3. Open an invited workspace: `GET /v1/workspaces` returns the workspace and the invite disappears
   from the pending list.

## Symptoms when the Action is missing or half configured

| Access token                       | Console shows                                  | Pending invite binds |
| ---------------------------------- | ---------------------------------------------- | -------------------- |
| no `email`                         | "Your sign-in does not include an email claim" | no                   |
| `email`, no `email_verified: true` | nothing, and no invite                         | no                   |
| `email` and `email_verified: true` | the workspace                                  | yes                  |

The second row is the silent case: the console checks only for `email`, the API requires
`email_verified === true`. Apply the whole Action rather than the `email` line alone.
