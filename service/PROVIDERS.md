# Optional sign-in providers

The hosted Fallline app enables Google and Apple independently. Username and password accounts do not need either provider. The GitHub Pages copy links to the hosted app for account features.

## Register the hosted app

Use the public HTTPS origin that serves the account API. These are the return URLs for the current deployment.

| Provider | Exact redirect or return URL | Server environment variables |
| --- | --- | --- |
| Google | `https://fallline-whistler.cleverbarge9.chatgpt.site/api/auth/callback/google` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Apple | `https://fallline-whistler.cleverbarge9.chatgpt.site/api/auth/callback/apple` | `APPLE_CLIENT_ID`, `APPLE_CLIENT_SECRET` |

If a provider requires proof of domain ownership you cannot supply for this host, first connect a domain you control. Register that same origin with the provider and update Fallline's account links and allowed origins to use it.

### Google

1. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), configure the app’s branding, audience and test users. Create a **Web application** OAuth client and add the exact Google redirect URI above.
2. Set `GOOGLE_CLIENT_ID` to the web client ID ending in `.apps.googleusercontent.com`. Add its matching `GOOGLE_CLIENT_SECRET` as a server secret. Follow [Google’s web client setup and verification guidance](https://developers.google.com/identity/openid-connect/openid-connect) before opening access to everyone.
3. Fallline requests `openid email`. It discards the email and uses only the signed subject to identify the account. The browser receives a PKCE challenge. Its verifier stays on the server.

### Apple

1. In [Apple Developer](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web/), enable Sign in with Apple on a primary App ID. Create a Services ID for the website and connect it to that App ID. Register the hosted domain and exact Apple return URL above.
2. Use the **Services ID** as `APPLE_CLIENT_ID`. Create a Sign in with Apple signing key for the primary app. Keep the downloaded private key in secure storage outside the project.
3. Generate a signed [Apple client secret](https://developer.apple.com/documentation/SigninwithAppleRESTAPI/Generate-and-validate-tokens?changes=l_5) in a trusted environment. Set `APPLE_CLIENT_SECRET` to the resulting compact JWT. Sign with ES256 and the key ID in `kid`. Use your Team ID as `iss`, Services ID as `sub`, `https://appleid.apple.com` as `aud`, and Unix seconds for `iat` and `exp`. Keep the lifetime under six months (at most 15,777,000 seconds). **Never upload the private key to the app.**
4. Schedule rotation before expiration. Sign a new JWT with the current key, replace the secret and test a fresh login. When rotating the key itself, verify the replacement before retiring the old key. The app hides Apple sign-in when the configured JWT is malformed, mismatched, expired or within one minute of expiry. Apple verifies the signature during the exchange.

Apple returns the authorization code by [form POST](https://developer.apple.com/documentation/signinwithapple/incorporating-sign-in-with-apple-into-other-platforms). No Apple name or email scope is requested. The app must allow the callback’s browser binding on that cross-site return without relaxing the normal session cookie.

## Verify each provider

Enter secrets in the server’s environment configuration. Keep them out of browser code, Git, support messages and logs. Reload the hosted app after applying the configuration. A visible button confirms local configuration checks only. Use a designated test account to check consent, cancellation, sign-out and repeat sign-in on the actual registered domain. Confirm that a repeated sign-in restores the same profile. A matching email or display name must never join two accounts.

Run `node --test service/federated-test.mjs` from the repository root for offline coverage. The tests use generated keys and simulated responses from both providers. They cannot confirm domain approval, registered return URLs or live credentials.
