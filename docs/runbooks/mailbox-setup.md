# Mailbox setup (Gmail or Zoho)

Do [sending-domain.md](sending-domain.md) first. Choose **one** provider for all mailboxes: `MAILER` is a single setting. Gmail (Google Workspace) is the default choice; Zoho Mail is the low-budget pilot option.

Until `MAILER` is changed, the app uses the fake mailer and sends nothing. When `MAILER=gmail` or `MAILER=zoho` is set but a key below is missing, the app refuses to start and names the missing keys. It never falls back to the fake mailer silently.

Secrets go only in the repo-root `.env.local`. Never commit them and never paste them into logs, chat or issues.

## Gmail (Google Workspace)

### Mailboxes

- [ ] In Google Workspace, add each sending subdomain (`in.mail.<ourdomain>`, `us.mail.<ourdomain>`) as a secondary domain or alias domain.
- [ ] Create one mailbox per market, for example `outreach-in@in.mail.<ourdomain>` and `outreach-us@us.mail.<ourdomain>`.
- [ ] Add each market's unsubscribe address as an alias of that market's mailbox (see sending-domain.md step 6).
- [ ] Set `MAILBOX_IN_FROM`, `MAILBOX_US_FROM`, `MAILBOX_IN_UNSUBSCRIBE` and `MAILBOX_US_UNSUBSCRIBE` in `.env.local`.

### OAuth client

- [ ] In the Google Cloud project from [google-cloud-setup.md](google-cloud-setup.md), enable the **Gmail API**.
- [ ] OAuth consent screen: user type **Internal** (Workspace only). An External app left in "Testing" issues refresh tokens that expire after 7 days.
- [ ] Add these scopes and no others:
  - `https://www.googleapis.com/auth/gmail.send`
  - `https://www.googleapis.com/auth/gmail.readonly`
- [ ] Credentials, Create credentials, OAuth client ID, application type **Desktop app**.
- [ ] Put the client id and secret in `.env.local` as `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`.

### Refresh token per mailbox

Repeat for each mailbox (IN, then US), signed in as **that** mailbox:

- [ ] Run the OAuth installed-app flow with the Desktop client and the two scopes above, `access_type=offline` and `prompt=consent` (for example Google's OAuth 2.0 Playground with "Use your own OAuth credentials" ticked, or any local OAuth helper). Sign in as the mailbox being set up.
- [ ] Copy the refresh token into `.env.local`: `GMAIL_REFRESH_TOKEN_IN=` for the India mailbox, `GMAIL_REFRESH_TOKEN_US=` for the US mailbox.
- [ ] Clear the token from the tool you used (Playground: remove the stored credentials).

### Switch on

- [ ] Set `MAILER=gmail` in `.env.local` and restart the app.
- [ ] The app starts with no `IntegrationConfigError` in the start-up log.
- [ ] Start with the warm-up caps in [warm-up.md](warm-up.md).

To revoke: Google Account, Security, Third-party access, remove the app, then delete the token from `.env.local`.

## Zoho Mail

### Plan and data centre

- [ ] Use **Mail Lite** or higher. The free plan has no IMAP, and the poller needs IMAP to read replies, bounces and unsubscribes.
- [ ] Pick the data centre that matches the account and set the hosts in `.env.local`:

| Account data centre | `ZOHO_SMTP_HOST` | `ZOHO_IMAP_HOST` |
| --- | --- | --- |
| India (`zoho.in`, the default in `.env.example`) | `smtppro.zoho.in` | `imappro.zoho.in` |
| US and global (`zoho.com`) | `smtppro.zoho.com` | `imappro.zoho.com` |

The `pro` hosts are for organisation (domain) accounts, which a paid plan is. Ports: `ZOHO_SMTP_PORT=465` (implicit TLS) and `ZOHO_IMAP_PORT=993`.

### Mailboxes and app passwords

- [ ] Add and verify each sending subdomain in the Zoho Mail Admin console.
- [ ] Create one mailbox per market and add the market's unsubscribe address as an alias of it.
- [ ] Turn on two-factor authentication for each mailbox, then create an **app password** (My Account, Security, App passwords) named `leadgen`.
- [ ] In `.env.local`: `ZOHO_USER_IN` / `ZOHO_PASSWORD_IN` and `ZOHO_USER_US` / `ZOHO_PASSWORD_US` (the user is the full mailbox address; the password is the app password, never the account password).
- [ ] In each mailbox's Zoho settings, make sure IMAP access is enabled.

### Switch on

- [ ] Set `MAILER=zoho` in `.env.local` and restart the app.
- [ ] The app starts with no `IntegrationConfigError` in the start-up log.
- [ ] Start with the warm-up caps in [warm-up.md](warm-up.md).

To revoke: delete the app password in Zoho, then remove it from `.env.local`.

## How the app sends (for reference)

- Messages are plain text only: no HTML, no images, no tracking pixels (AGENTS hard rule 9).
- Every message carries the footer and a `mailto:` `List-Unsubscribe` header. The send worker runs the compliance gate (`assertSendable()`) immediately before each send; the mailers themselves never decide whether a message may be sent.
- Logs record message ids and lead ids only, never tokens, passwords or email bodies.
