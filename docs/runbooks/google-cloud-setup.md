# Google Cloud setup

Needed from Phase 1 (discovery). Nothing in the code reads the key yet.

## Steps

1. In the Google Cloud console, create a new project (for example `leadgen-local`) and attach a billing account. Places API (New) needs billing enabled even when usage stays inside the free monthly limits.
2. Open APIs and Services, Library, and enable **only** these two:
   - Places API (New)
   - PageSpeed Insights API
3. **Do not enable the Custom Search JSON API.** It is closed to new customers and shuts down on 1 January 2027; web search goes through Brave instead (ARCHITECTURE §3.2).
4. Create an API key (APIs and Services, Credentials). Under API restrictions choose "Restrict key" and select only Places API (New) and PageSpeed Insights API. If this machine has a static public IP, also add an IP address application restriction; if not, leave it unrestricted by IP and rely on the API restriction plus quotas.
5. Put the key in the repo-root `.env.local` as `GOOGLE_MAPS_API_KEY=...`. Never commit it, never paste it into logs or chat.

## Daily quota caps

Caps keep usage inside the free monthly limits. Method: in the console go to APIs and Services, then the API, then Quotas and system limits, and for each billable method edit "Requests per day" and set a limit. Divide the monthly free allowance by about 30 and round down for safety.

Free-tier figures change. **Confirm the current free monthly usage caps on Google's Maps Platform pricing page before filling this table**, and note the date you checked.

| API / method (SKU) | App daily cap | App monthly cap | Current free monthly cap | Google daily quota to set | Checked on |
| --- | --- | --- | --- | --- | --- |
| Places API (New): Text Search (IDs only) | 200 | 4800 | _to fill_ | _to fill_ | _date_ |
| Places API (New): Nearby Search | 200 | 4800 | _to fill_ | _to fill_ | _date_ |
| Places API (New): Place Details (Enterprise fields in our mask) | 40 | 950 | _to fill_ | _to fill_ | _date_ |
| Places API (New): Place Details, reviews | 40 | 950 | _to fill_ | _to fill_ | _date_ |
| PageSpeed Insights API | 500 | none | _to fill_ | _to fill_ | _date_ |

The app caps are `DEFAULT_API_BUDGETS` in `packages/core/src/usage`. For each Places method, set a matching per-method "Requests per day" quota cap on the Google Cloud Quotas page (at or just above the app's daily cap, never higher than the free monthly allowance divided by 30), and check the free usage caps on the Maps Platform pricing page before filling the "Current free monthly cap" column. Place Details with the phone and website fields, and with reviews, bills at the Enterprise tier, so those two rows are the tightest.

The app also has its own per-API daily and monthly request caps (ARCHITECTURE §3.1); the Google quotas are the backstop.

## Budget and alert

In Billing, Budgets and alerts, create a budget for the project at a small amount (suggested placeholder: _to fill_, for example a few dollars) with alerts at 50%, 90% and 100% to the owner's email. A budget alert does not stop spending by itself, so the quota caps above matter.

## Checks

- Credentials page shows the key restricted to exactly two APIs.
- Library shows only the two APIs above enabled (Custom Search JSON API absent).
- `.env.local` holds the key and `git status` shows no secrets staged.
