# Search API keys

Website discovery uses a search API. It never scrapes Google (AGENTS hard rule 2).

## Brave Search API (default real provider)

1. Create an account at https://brave.com/search/api/ and subscribe to a plan with a free monthly allowance.
2. Create an API key in the dashboard.
3. Put it in `.env.local` (never commit it):
   ```
   SEARCH_PROVIDER=brave
   BRAVE_SEARCH_API_KEY=<your key>
   ```
4. If the key is missing while `SEARCH_PROVIDER=brave`, startup fails with `IntegrationConfigError` naming the key. The default is `SEARCH_PROVIDER=fake`.
5. Calls are counted as `brave:web` and limited by the default budget (60/day, 1800/month). Adjust in settings if your plan differs.

## Gemini grounding (optional, off by default)

1. Create a Gemini API key in Google AI Studio.
2. In `.env.local`:
   ```
   GEMINI_GROUNDING=on
   GEMINI_API_KEY=<your key>
   ```
   The model id comes from the `GEMINI_MODEL` env var documented in `.env.example`.
3. Display rules: wherever a grounded answer is shown, render the returned Search suggestions chip (`searchEntryPointHtml`) unmodified. Do not store grounded answers; keep only decisions derived from them (such as a chosen website URL).
4. Calls are counted as `gemini:grounded` (default budget 20/day, 500/month).

## Not allowed

Do not use the Google Custom Search JSON API, SerpAPI, or any scraping of Google result pages. A test fails the build if adapter sources reference them.
