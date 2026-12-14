# German before bed

A personal German A1 tracker with video lessons, a configurable local study day, and browser reminders on phone and desktop. The two fixed Germantoon courses include [33 A1.1 videos](https://www.youtube.com/playlist?list=PL_Lje8xtkLIrDBN78pbFG5r1xFOIHXIBj) and [30 A1.2 videos](https://www.youtube.com/playlist?list=PL_Lje8xtkLIqeaHwE43KXKy9BMPyuCa5m). No YouTube API key is needed.

Choose **Done** to enter an assignment or explicitly select **No homework assigned**. Saving credits the lesson immediately. Confirm pending work on Today to continue. Editing an assignment through Progress requires fresh confirmation. A 10-question self-check unlocks A1.2 progression at 8 correct answers after finishing or skipping the A1.1 videos. YouTube links remain available in Progress.

These instructions cover a new installation. Back up existing databases before applying migrations.

## License and course credits

Copyright © 2026 Abdelrahman Ahmed. The tracker’s original code and documentation are licensed under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). Third-party libraries and fonts retain their own licenses.

If you run a modified version as a web service, prominently offer everyone who interacts with it online free access to the corresponding source code for the version they use. See section 13 of the license.

[Germantoon](https://www.youtube.com/@learngermanonlinegermantoo3754) created the A1.1 and A1.2 courses. The tracker stores video IDs, lesson titles and playlist order to organize study sessions. It streams lessons through YouTube’s embedded player. This repository contains no video files.

The tracker’s license grants no rights to Germantoon’s videos, branding or other third-party course material, including any protected content in the lesson listings. Follow [YouTube’s Terms of Service](https://www.youtube.com/static?template=terms) when embedding videos.

## Local preview

Use Node 24. If this checkout has no `wrangler.jsonc`, copy `wrangler.example.jsonc` to that name first. Keep the installation's actual routes, database binding and secrets local.

```sh
npm ci
npm run typecheck
npm test
npm run dev
```

Open [the local tracker](http://127.0.0.1:8787). The preview uses a local D1 database and bypasses Google sign-in on loopback. The default study days are Saturday, Sunday and Monday. The local owner may retain a legacy 02:00 cutoff until setup is saved.

## First visit and lessons

Setup on Today asks for weekdays and time zone, then offers a reminder and one optional follow-up. New profiles start each study day at midnight. Select **I study after midnight** to choose a later bedtime cutoff. The suggested time is 02:00. Lessons and reminders before that cutoff count toward the previous day. Both alerts use the same weekdays. With no weekdays selected, study anytime without alerts. Enable notifications per device in Settings.

The browser suggests a time zone. Saving keeps that zone across devices until changed in Settings. Returning learners can use **Run setup again**. Skipping leaves the schedule unchanged and dismisses setup in this browser. Direct lesson links bypass setup.

Migration 0009 keeps existing study days and prior Cairo credit. If a merged schedule would add previously silent study days, reminders are paused until re-enabled. Changes to time zone and cutoff apply to future completions, including when saved work syncs late.

Today uses short lesson headings and a wide player. Pace and Study week appear beside it when space permits, otherwise below. Progress retains both playlists and their original titles.

Run `npm run build` and then `node scripts/check-lessons.mjs` for a local Chrome walkthrough. Set `CHROME_PATH` for a custom executable. The check uses a temporary in-memory database and a stand-in for the embedded video.

## Progress and estimated finish

Today shows the active playlist as numbered tiles on desktop and mobile. Select a completed or skipped video to replay it without changing progress. Select the current lesson to return. Future videos stay locked until you finish or explicitly skip the current lesson. Progress shows every playlist video and a Monday-first calendar of completed lessons by credited study date.

Choose **Undo** beside a completed or skipped video to return it to the playlist queue. The calendar and pace use the updated study credit after the change syncs.

The initial planned finish assumes one video per selected study day. After three distinct credited dates in the current playlist within the last 28 days, the forecast uses measured pace and shows the week starting Monday. Skips reduce the remaining video count.

## Owner deployment

1. Sign in to the owner’s Cloudflare account with `npx wrangler login`. Set up the account’s `workers.dev` subdomain in the Workers & Pages dashboard. The tracker URL will be `https://german-learning-tracker.<subdomain>.workers.dev`. [Cloudflare workers.dev setup](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
2. Run `npx wrangler d1 create german-learning-tracker`. Replace the example `database_id` in `wrangler.jsonc` with the returned ID. Apply the migrations with `npx wrangler d1 migrations apply DB --remote`, then run `npm run deploy`.
3. Create a Google OAuth client of type **Web application**. Add the exact HTTPS tracker URL followed by `/api/auth/callback` as an authorized redirect URI. If the OAuth app is in Testing, add the owner’s account as a test user. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `OWNER_EMAIL` with `npx wrangler secret put NAME`, running it once for each name. Use the Google email that should have access to the tracker. [Google OAuth configuration](https://developers.google.com/identity/protocols/oauth2/web-server)
4. Generate the push keys once with `node scripts/vapid.mjs mailto:you@example.com`, using your email. Upload them with `npx wrangler secret bulk .env.vapid.json`. Keep the private key secure and reuse it for later deployments so device subscriptions keep working. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
5. The example configuration limits sign-in to the owner. To accept learners, configure a Turnstile widget for your hostname, set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` with Wrangler, then set `PUBLIC_SIGNUP` to `"1"` in `wrangler.jsonc` and redeploy. Verify Google supports external accounts and check the owner account first. The owner can pause new accounts, suspend members and disable test reminders in Settings.

### Free tier

One trigger per minute runs approximately 1,440 times per day. As of 22 November 2026, Cloudflare lists 100,000 requests per day and 10 ms CPU per Cron invocation on Workers Free. D1 Free includes 5 million rows read and 100,000 rows written per day, with 5 GB total included storage. The single-owner workload targets these allowances. Check the deployed Worker’s CPU and Cron history during the device test. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)

## Locked Samsung acceptance test

Run this first once the owner’s HTTPS deployment is ready. New Cron Triggers can take up to 15 minutes to propagate. [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

1. Open the HTTPS tracker in Chrome on the Samsung and sign in. In **Settings → Reminder devices**, choose **Enable reminders here**, allow notifications, and confirm the Phone row shows reminders enabled. Choose **Send test reminder** on that row and verify receipt.
2. Pick a study day with an unfinished lesson. Temporarily put both reminders a few minutes apart in the future, in Cairo time. Save the schedule, close the tracker tab, turn off the PC, and lock the phone with its normal evening sound and notification settings.
3. Dismiss the first scheduled notification and verify the second still arrives. Record the actual arrival times and sound for each. On a separate scheduled run, tap the first reminder and verify that it opens the named lesson. Use **Check in** on the follow-up and finish with the homework form.
4. On another study day, mark the lesson Done on Windows before the follow-up. Verify the phone stays quiet. Open an old check-in and verify the next lesson has no new completion. Restore the preferred study and reminder times after the test.

### Connecting both devices

Saving a schedule with reminders opens **Reminder devices**. Choose **Enable desktop reminders**, allow notifications in the browser, then try **Send test reminder**. Android users can scan the QR code, open the link in Chrome, sign in with the same account and choose **Enable phone reminders**. Scanning opens a web page. It does not install an app or share credentials. Each device needs its own permission. Settings supports testing or disconnecting them independently.

The QR code is generated in the browser from the hosted HTTPS origin and the reminder setup route. Loopback previews cannot connect a phone. Without push keys the local preview uses browser notifications while the tab is running. Closing or suspending the tab can stop those local reminders.

### Desktop reminders

Open the HTTPS tracker in Chrome or Microsoft Edge on Windows and follow the same steps in the Desktop row. The phone and desktop use the same schedule, and each has its own test and disconnect controls. To check desktop delivery, send a test, close the tracker tab, and confirm a scheduled notification appears in Windows.

Local checks cover time zones, daylight saving time, playlist order, offline sync, replay safety, and encrypted pushes through simulated services. Verify actual reminders separately on each device.
