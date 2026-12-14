# Mailbox warm-up

A new mailbox on a new subdomain has no reputation. Sending too much too soon lands mail in spam for weeks. Warm up each mailbox for 2 to 4 weeks before running at full volume. Do this after [sending-domain.md](sending-domain.md) and [mailbox-setup.md](mailbox-setup.md).

The cap is the mailbox's **daily new contacts** setting in Settings (default 30, hard ceiling 100 enforced by the compliance gate). It limits first-touch emails to new contacts.

## Plan (per mailbox)

| Week | Daily new contacts cap | Condition to move on |
| --- | --- | --- |
| 1 | 5 | No complaints; hard bounces under 2% |
| 2 | 10 to 15 | Complaint rate under 0.1%; hard bounces under 2%; Postmaster reputation not "Bad" |
| 3 | 20 | Same as above |
| 4 | 30 (the default cap) | Same as above |
| Later | Raise slowly in Settings, at most 100 | At least 2 further clean weeks at the current level before each raise; raise by no more than 10 a day at a time |

- [ ] Week 1 started on _date_ for the IN mailbox, _date_ for the US mailbox.
- [ ] Each step up is written down here with the date and the rates at the time.
- [ ] Keep each market on its own mailbox: never use the IN mailbox to send to US leads or the reverse.
- [ ] Use the most promising leads (grades A and B) first; early replies help reputation.

## Thresholds to watch

Check the dashboard deliverability panel and Google Postmaster Tools at least every working day during warm-up.

| Metric | Target | Action |
| --- | --- | --- |
| Spam complaint rate | under 0.1% | At 0.1% or above: drop back one step and review targeting and copy. |
| Spam complaint rate | **hard stop at 0.3%** | Pause sending (the app auto-pauses; also use the global kill switch if needed). Do not resume until the cause is found and the rate has fallen. |
| Hard bounce rate | under 2% | At 2% or above: pause the campaign and check the address sources. |
| Postmaster domain reputation | Medium or High | At Low or Bad: drop back to 5 a day and hold. |

## If something goes wrong

- [ ] Pause the affected mailbox's campaigns (or the global kill switch).
- [ ] Check MXToolbox for blacklist listings and SPF, DKIM and DMARC failures.
- [ ] Restart the plan from week 1 caps once the cause is fixed.
- [ ] Never delete suppression entries to "recover" volume: unsubscribes, bounces and complaints are permanent (AGENTS hard rule 4).
