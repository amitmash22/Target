# Target

A Progressive Web App for daily targets, streaks and deadlines. It's plain HTML, CSS and JavaScript with no build step and only relative paths, so it runs from any folder, including a GitHub Pages project site.

## Features

- **Trackers.** Each has a name, unit, daily target, a goal of "at least" or "at most", an icon and a color. Entries are added up per day. You can log entries for past days too.
- **Today.** Shows a progress ring, status and streak for each tracker, plus the overall streak and the tasks due soon.
- **Streaks.** Counts the days in a row a target was met, for each tracker and overall, and keeps the best streak.
  - If today isn't finished yet, the count runs from yesterday.
  - An "at least" target counts for today as soon as you reach it.
  - An "at most" target only counts once the day is over, because it can still be broken until midnight.
  - For an "at most" target, a day with nothing logged counts as untracked, not as met. Log `0` for a clean day.
  - The overall streak counts a day when every tracker that existed on that day met its target.
- **Tasks.** Each has a title, notes, a deadline and an optional time.
  - A month calendar marks the deadline days.
  - A "Due soon" list shows tasks that are overdue or due in the next 3 days.
  - **Add to Calendar** downloads an `.ics` event with a reminder 3 days before the deadline.
- **Stats.** Shows a heatmap of the last 15 weeks and a daily bar chart for each tracker over the last 7, 14, 30 or 90 days, with a target line. Tap or drag a chart to inspect a day.
- **Settings.** Export and import all your data as JSON, erase all data, and reorder trackers.
- **Offline.** A service worker caches the app. Data is stored in IndexedDB.

## Deploy to GitHub Pages

1. Push this folder to a GitHub repository.
2. On GitHub, open **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, and save.
3. Open `https://<user>.github.io/<repo>/` in **Safari** on your iPhone. Tap **Share → Add to Home Screen**.

The app installed on the home screen keeps its own storage, separate from Safari. To move data between them, export it from one and import it into the other.

## Updating

After you change any file, bump `VERSION` in `sw.js`, for example `target-v1.0.1`. Installed copies then download the new files and show an "Updated — Reload" prompt.

## Files

```
index.html          app shell
css/app.css         styles (light and dark, safe areas, tab bar)
js/app.js           UI: screens, sheets, charts, import/export
js/logic.js         pure logic: dates, totals, streaks, .ics, import validation
js/db.js            IndexedDB wrapper
sw.js               offline cache
manifest.json       PWA manifest
icons/              app icons (regenerate with: python3 tools/make-icons.py)
```

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000/
```

A service worker needs `http://localhost` or HTTPS. Opening `index.html` directly as a file won't work.
