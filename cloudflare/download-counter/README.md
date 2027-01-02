# One Flame download service

A Cloudflare Worker at `https://download.oneflamegame.com/get`. The download page's form is the only way in: it sends the release, the version of the terms and the ticked box. When all three are right, the service reads that release's ZIP from a private R2 bucket, checks that it is exactly the approved file, hands it over and counts one download.

Nothing else gives out a file. There is no address for a ZIP or a game file, no GET, no signed link, and the bucket has no public address. Old addresses such as `/one-flame-v1.0.0.nes` answer "not found". A missing tick, a changed form, old terms, a form on another website, or a stored file that isn't the approved one gets a short page in the visitor's language, with the way back to the download page. It is never counted or cached.

**It is closed until a release is in `src/releases.js`.** With no entries, even a perfect form gets nothing.

A ticked box that arrives here says that someone ticked it. It can't prove who. Nothing about it is stored.

## What is counted

For each ZIP it hands over, the service records one data point in Workers Analytics Engine, with six values:

| Column | Holds | Example |
|---|---|---|
| `blob1` | version | `1.0.0` |
| `blob2` | browser name | `Chrome`, `Safari`, `Firefox`, `Edge`, `Samsung Internet`, `Opera`, `other` |
| `blob3` | operating system | `Windows`, `macOS`, `iOS`, `Android`, `ChromeOS`, `Linux`, `other` |
| `blob4` | device type | `desktop`, `phone`, `tablet` |
| `blob5` | country, from Cloudflare's request data | `US` (`unknown` if Cloudflare gives none) |
| `blob6` | which download page the form was on | `/download/`, `/de/download/`, or `other`, or `none` |

It keeps no IP address, user-agent string, cookie or identifier, and nothing about the box. The Worker writes no logs, and `deploy.mjs` keeps Cloudflare's stored request logs off for it. Bots, crawlers and spiders aren't counted. If counting fails, the download still works. One count means the service began handing over the file. It doesn't show that the download finished.

GitHub's own count of release files no longer exists as a second number, because the game isn't a public GitHub file.

## Cost

It is made for the free plans: 100,000 Worker requests a day, 100,000 data points a day, and in R2 10 GB stored, 10 million reads a month, and no charge for sending files out. One release is about half a megabyte. Cloudflare keeps the data points for three months and the ZIPs until they are deleted.

## Set it up

`deploy.mjs` uses Cloudflare's API and nothing else. It needs `CLOUDFLARE_API_TOKEN` in its environment, never in a file. It puts up the Worker and attaches `download.oneflamegame.com`. From the first release on it also makes and checks the private bucket, so the token then needs **Workers R2 Storage: Edit** too. It changes nothing without `--apply`, and it never touches another Worker, bucket or DNS record.

```
node cloudflare/download-counter/deploy.mjs
node cloudflare/download-counter/deploy.mjs --apply
```

Check the code first, with made-up data and nothing online:

```
node --test cloudflare/download-counter/test/service.test.mjs
```

## Each release

The game file, and any ZIP with it, never goes in this repository, in GitHub, or on the website.

1. Have the exact approved game file, its approved SHA-256, and the owner's yes for this release and this version of the terms.
2. Check that the terms are live first: `https://oneflamegame.com/terms/v2/` and the addresses in `NOTICE.txt`.
3. Make the ZIP in a folder outside every repository. It holds three files, just as they are: `one-flame-v<version>.nes`, `TERMS.txt` and `NOTICE.txt`. The same files always make the same ZIP.
   ```
   node cloudflare/download-counter/make-release.mjs <game file> --version 1.0.0 --game-sha256 <approved SHA-256> --terms 2 --texts <built site>/terms/v2 --out <private folder>
   ```
4. Open that exact ZIP in Classic Cart Studio. It should show one game, ignore the two text files, and give back a game file with the approved SHA-256. Playing it through is a separate check.
5. Put the first printed record in `src/releases.js`, and run the tests.
6. Upload the ZIP and the service: `node cloudflare/download-counter/deploy.mjs --zip <the ZIP> --apply`. It refuses a ZIP that isn't in `src/releases.js`.
7. Put the second printed record in `src/data/release.json`, build the site, and look at the download page in every language. Commit, push, and check the live form: unticked, ticked through the box of terms (Agree works only at the end of them), and without scripts. Compare the SHA-256 of the file it gives you with both records.
8. Keep a private dated record: pictures of the terms, the notice and both states of the form, their text and SHA-256, the release and deployment IDs, the exact addresses, and the date, time and time zone. Keep nothing about the people who download.

**To close a release:** set `src/data/release.json` back to `{"released":false}`, take the release out of `src/releases.js` or set its `open` to `false`, and run `deploy.mjs --apply`. The service stops at once. The ZIP can stay in the private bucket.

**To take the whole service down:** in Cloudflare, remove the custom domain `download.oneflamegame.com` from the Worker `one-flame-download-counter`, then delete the Worker. Delete the bucket `one-flame-downloads` last, and only when it is empty.

## Read the counts

1. Create an API token: in the Cloudflare dashboard, open **My Profile** > **API Tokens** > **Create Token** > **Create Custom Token**. Give it the permission **Account** | **Account Analytics** | **Read**, for your account only, and create it. Copy the token; Cloudflare shows it once.
2. Copy your account ID from the Cloudflare dashboard.
3. In PowerShell, put both into environment variables for this session only. Never put the token in a file.
   ```powershell
   $env:CF_ACCOUNT_ID = "your account ID"
   $env:CF_ANALYTICS_TOKEN = "your token"
   ```
4. Run a query. This one shows downloads per day for the last 90 days:
   ```powershell
   $query = "SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, SUM(_sample_interval) AS downloads FROM one_flame_downloads WHERE timestamp > NOW() - INTERVAL '90' DAY GROUP BY day ORDER BY day"
   Invoke-RestMethod -Method Post -Uri "https://api.cloudflare.com/client/v4/accounts/$env:CF_ACCOUNT_ID/analytics_engine/sql" -Headers @{ Authorization = "Bearer $env:CF_ANALYTICS_TOKEN" } -Body $query | ConvertTo-Json -Depth 5
   ```
   The counts are in `data`. Analytics Engine may sample data points when there are very many, so the queries add up `_sample_interval` instead of counting rows; at this site's volume every download is kept.

Swap in any of these queries:

Downloads per version:
```sql
SELECT blob1 AS version, SUM(_sample_interval) AS downloads FROM one_flame_downloads GROUP BY version ORDER BY downloads DESC
```

Downloads per browser:
```sql
SELECT blob2 AS browser, SUM(_sample_interval) AS downloads FROM one_flame_downloads GROUP BY browser ORDER BY downloads DESC
```

Downloads per operating system:
```sql
SELECT blob3 AS os, SUM(_sample_interval) AS downloads FROM one_flame_downloads GROUP BY os ORDER BY downloads DESC
```

Downloads per country:
```sql
SELECT blob5 AS country, SUM(_sample_interval) AS downloads FROM one_flame_downloads GROUP BY country ORDER BY downloads DESC
```

Downloads per device type:
```sql
SELECT blob4 AS device, SUM(_sample_interval) AS downloads FROM one_flame_downloads GROUP BY device ORDER BY downloads DESC
```

Downloads per referring page:
```sql
SELECT blob6 AS page, SUM(_sample_interval) AS downloads FROM one_flame_downloads GROUP BY page ORDER BY downloads DESC
```

Add `WHERE timestamp > NOW() - INTERVAL '30' DAY` before `GROUP BY` to look at the last 30 days only. Because Cloudflare keeps data points for three months, run the per-version query now and then and keep the totals if you want a running count over a longer time.
