# Taaklaro

Set SMART goals with a step-by-step wizard, update them all at once with the **Check-in** wizard, see progress at a glance (Overview, Board, Timeline), and sync goals to **Google Tasks** or **Outlook.com / Microsoft To Do**.

It's a static single-page app: no server and no build step. Goals are stored in the browser (localStorage). Sync talks directly from the browser to Google or Microsoft using the signed-in user's own account.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page layout and styles |
| `app.js` | All app logic: wizard, views, sign-in, sync |
| `config.js` | **Your Google and Microsoft client IDs.** Fill in once so users just tap "Sign in". |
| `manifest.webmanifest`, `icon-*.png`, `apple-touch-icon.png`, `favicon.png` | Installable app ("Add to Home Screen") |
| `sw.js` | Service worker: the app opens offline. Bump `VERSION` in it when you change files. |
| `.nojekyll` | Tells GitHub Pages to serve files as-is |

## Deploy to GitHub Pages

1. Create a repo (for example `taaklaro`) and put all these files in the root of the `main` branch.
2. Repo **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. Your app will be at `https://<your-username>.github.io/taaklaro/`.

That exact address, **with the trailing slash**, is your **redirect URI** in the steps below. The app's Settings screen shows it too, with a Copy button.

## Connect Google Tasks

1. Go to https://console.cloud.google.com/ and create a project.
2. **APIs & Services → Library**: enable **Google Tasks API**.
3. **OAuth consent screen** (Google Auth Platform): user type **External**, app name *Taaklaro*, your email. Under **Audience → Test users**, add every Gmail address that will use the app. While the app is in "Testing", only these users can sign in.
4. **Clients → Create client → Web application**:
   - Authorised JavaScript origin: `https://<your-username>.github.io`
   - Authorised redirect URI: `https://<your-username>.github.io/taaklaro/`
5. Copy the **Client ID** into `googleClientId` in `config.js` and push. Users then see **Sign in with Google** in Settings.

Google sign-ins in a browser-only app last about an hour. After that, tapping Sync briefly sends you through Google sign-in again.

## Connect Outlook.com / Microsoft To Do

1. Go to https://entra.microsoft.com/ → **App registrations → New registration**. If you only have a personal Microsoft account, sign up for a free Azure account first; it creates the directory you need.
2. Supported account types: **Personal Microsoft accounts only**.
3. Redirect URI: platform **Single-page application (SPA)**, value `https://<your-username>.github.io/taaklaro/`.
4. **API permissions → Add → Microsoft Graph → Delegated → `Tasks.ReadWrite`**.
5. Copy the **Application (client) ID** into `microsoftClientId` in `config.js` and push. Users then see **Sign in with Microsoft**.

Microsoft sign-ins refresh automatically, so you stay connected.

Client IDs are not secrets, so committing them is fine. If `config.js` is left empty, Settings lets each person paste their own ID instead.

### Why Google sign-in only lasts about an hour

Taaklaro uses standard OAuth 2.0. Google only gives long-lived sign-ins (refresh tokens) to apps that hold a client secret, and a website with no server can't keep a secret. So Google sign-ins last about an hour, and tapping sync after that briefly goes through Google sign-in again. Fixing this needs a tiny token server, such as a free Cloudflare Worker. Microsoft supports long-lived sign-ins for browser apps (PKCE), so it stays signed in.

While your Google project is in **Testing**, only the test users you add can sign in. Opening it to anyone means publishing the app, and Google will likely ask you to submit it for verification first.

## How sync works

- Each goal becomes a task in a list named **Taaklaro goals** (configurable). **The task's due date is the goal's next check-in.** After a check-in it moves to the next one, and a missed check-in leaves the task overdue, so Google Tasks and To Do remind you. The notes show the next check-in, any missed check-ins, the final deadline, status, % done and the full SMART plan.
- Milestones become **subtasks** in Google Tasks (with due dates) or **steps** in To Do. To Do steps have no dates, so milestone dates are listed in the task notes.
- Taaklaro is the source of truth for wording. Ticking a goal or milestone complete in Google Tasks or To Do syncs back. Edits to titles or notes made there are overwritten on the next sync.
- Deleting a goal in Taaklaro deletes its task. Deleting the task in the other app makes Taaklaro recreate it on the next sync.
- Sync runs when you tap the sync button, about a second after any change, and whenever the app comes back to the foreground.

## Status rules

| Status | Meaning |
|---|---|
| On track | Progress % is within 8 points of the share of time used, counted from the goal's **start date** (set on the Measurable step) to its deadline |
| Behind | Progress is more than 8 points behind the time used |
| Overdue | Past the deadline and not complete |
| Not started | 0% progress but not yet behind, or the start date is still in the future |
| Needs attention | Behind, overdue, a missed check-in, flagged at the last check-in as not relevant or not achievable, or a milestone past its date |

## Check-ins

Every goal has its own **check-in frequency**: daily, weekly, fortnightly or monthly. You set it on the Time-bound step of the wizard. Periods count from the goal's start date, so a weekly goal started on a Wednesday runs Wednesday to Tuesday.

- **Overview** shows how many check-ins are due, each goal's recent history (✓ checked in, × missed, dashed = current period), and its streak. A red banner appears when any goal has missed a check-in.
- **Missed check-ins** also appear in *Needs attention* and on board cards, e.g. "Missed 2 weekly check-ins in a row". They're only counted from the first day you used the app.
- **Check in now** steps through the goals that are due or have missed check-ins, missed ones first. "Check in anyway" runs through all open goals.
- On each goal you:
  1. **Colour in the meter** with a stylus or finger. Your earlier progress is blue; colour beyond it, and the further your colouring reaches without a gap, the higher your new number. Stylus pressure changes the line width. Use **Eraser** or **Start over** to fix mistakes, and − / + for an exact number.
  2. Tick off milestones.
  3. Answer **Is it still relevant?** and **Is it still achievable?** Answering anything other than "Yes" flags the goal. The summary then offers a shortcut into the wizard (Measurable step to adjust the target, or Relevant step to revisit why), and the flag stays in *Needs attention* until you edit the goal or answer "Yes" at a later check-in.
  4. Add an optional note. Notes appear on the goal's detail screen.
- The final screen summarises before → after for each goal.

Logging progress from a goal's detail screen also counts as that period's check-in.

## Data and privacy

Goals live only in the browser where they were created. Use **Settings → Export goals** for backups or to move to another device. Sign-in tokens are kept in localStorage on the device.
