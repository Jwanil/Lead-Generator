# Sending domain setup

Needed before `MAILER` is set to anything other than `fake`. Until then nothing is sent: the fake mailer writes each message under `<DATA_DIR>/fake-outbox/`.

Every step here is a human action at a DNS host, a mailbox provider or a monitoring service. The app never changes DNS.

## 1. Choose the sending subdomains

Use a dedicated subdomain per market, never the main company domain, so a reputation problem in one market cannot hurt the other or the company's own mail.

- [ ] India: `in.mail.<ourdomain>` (for example `in.mail.agency.example`)
- [ ] US: `us.mail.<ourdomain>` (for example `us.mail.agency.example`)
- [ ] Each subdomain has a simple website or a redirect to the main site, so recipients who look it up find the real company.
- [ ] Write down the sending and unsubscribe addresses per market (see step 6).

## 2. SPF

One TXT record per sending subdomain, listing only the provider that sends for it. Keep one SPF record per name.

- [ ] Gmail (Google Workspace): `in.mail.<ourdomain>  TXT  "v=spf1 include:_spf.google.com -all"`
- [ ] Zoho Mail: `in.mail.<ourdomain>  TXT  "v=spf1 include:zoho.in -all"` (India data centre) or `include:zoho.com` (`.com` data centre). Check the exact include in Zoho's admin console, which shows the record for your account.
- [ ] Repeat for `us.mail.<ourdomain>`.

## 3. DKIM

- [ ] Gmail: Google Admin console, Apps, Google Workspace, Gmail, Authenticate email. Generate a 2048-bit key for the subdomain, publish the `google._domainkey.<subdomain>` TXT record it shows, then press **Start authentication**.
- [ ] Zoho: Mail Admin console, Domains, the subdomain, Email configuration, DKIM. Add a selector, publish the TXT record it shows, then verify.
- [ ] Repeat for each market's subdomain.

## 4. DMARC

- [ ] Publish `_dmarc.<subdomain>  TXT  "v=DMARC1; p=none; rua=mailto:dmarc-reports@<ourdomain>; adkim=s; aspf=s"` for each subdomain.
- [ ] Read the aggregate reports weekly. When SPF and DKIM have aligned and passed for 2 to 4 weeks with no unexpected senders, change the policy to `p=quarantine`.
- [ ] Note the date of the change here: _date_.

## 5. Monitoring sign-up

- [ ] Google Postmaster Tools (postmaster.google.com): add and verify each sending subdomain. Watch the spam rate and domain reputation.
- [ ] Microsoft SNDS (sendersupport.olc.protection.outlook.com/snds): register the sending IPs if you have dedicated ones. With shared Google or Zoho IPs it shows little; sign up anyway and note that.
- [ ] MXToolbox (mxtoolbox.com): run the SPF, DKIM, DMARC and blacklist checks for each subdomain. All green before the first real send.
- [ ] mail-tester.com: send one plain message from each mailbox to the address it gives you (a manual send from the mailbox's own web client, not from this app). Aim for 9/10 or better and fix what it reports.

## 6. Unsubscribe mailbox per market

Every outbound message has a `mailto:` `List-Unsubscribe` header (AGENTS hard rule 5), built from the market's unsubscribe address. There is no web unsubscribe link and no `List-Unsubscribe-Post`: the tool is local only, and one-click HTTPS unsubscribe is required only for bulk senders (ARCHITECTURE §Compliance).

- [ ] `MAILBOX_IN_UNSUBSCRIBE` and `MAILBOX_US_UNSUBSCRIBE` are set in `.env.local`.
- [ ] Each one **delivers to the same mailbox the poller reads** for that market (an alias or a group that lands in that inbox, not a separate mailbox). Otherwise unsubscribe requests are never seen.
- [ ] Test it: from a personal address, email the unsubscribe address with subject `unsubscribe`, then confirm the message appears in the market's mailbox inbox.

## Checks

- [ ] MXToolbox shows SPF, DKIM and DMARC passing for both subdomains.
- [ ] A test message received in a Gmail account shows `SPF: PASS`, `DKIM: PASS`, `DMARC: PASS` under "Show original".
- [ ] Postmaster Tools lists both subdomains as verified.
- [ ] Then follow [mailbox-setup.md](mailbox-setup.md) and [warm-up.md](warm-up.md).
