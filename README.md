# Shift Happens

An iPhone Home Screen app for logging Uber shifts, mileage, and earnings. The site runs on GitHub Pages and the activity lives in a private Google Sheet.

## 1. Set up Google Sheets

1. Create a blank personal Google Sheet and name it **Shift Happens**. In **Share**, keep **General access** set to **Restricted**. Once you are ready, add George's Google address as an **Editor** if he wants to edit the Sheet itself.
2. In the spreadsheet, open **Extensions → Apps Script**. Delete the sample code in **Code.gs**. Paste the entire contents of `google/Code.gs` from this package and save the project.
3. In the Apps Script editor sidebar, click **+** next to **Services**, choose **Google Sheets API**, and click **Add**. The service identifier should be **Sheets**. With Apps Script's default Google Cloud project, adding the service enables its API.
4. Reload the spreadsheet tab. In the spreadsheet's new **Shift Happens** menu, choose **Connect this spreadsheet**. Review and authorize access using the Sheet owner's Google account. If authorization returns you to the Sheet without showing the code, run **Connect this spreadsheet** again.
5. Copy the pairing code from the dialog and keep it private. You can reopen the menu to see the same code later. The setup creates the tabs and starts with an estimated **$0.38/mile**.
6. Back in Apps Script, choose **Deploy → New deployment → Select type → Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone**, then choose **Deploy**. Copy the web app URL ending in **/exec**. The **Anyone** setting applies to the script URL. The spreadsheet stays Restricted, and the script requires the private pairing code for reads and writes. The URL alone does not grant access. A Google Workspace administrator may restrict this deployment option. A personal Gmail account is the simplest starting point.

## 2. Publish on GitHub Pages

1. Unzip the package. Use the files inside `shift-happens` as the repository root. Keep the original filenames and folder structure.
2. Optional but recommended. In `config.js`, put the **/exec URL** between the quotes so the phone setup only needs the pairing code. **Keep the private code out of GitHub.**
3. Create a **public** GitHub repository named `shift-happens` for free GitHub Pages. Initialize it with a README to create the `main` branch. At the repository root choose **Add file → Upload files**, then drag in the extracted app files and folders. Commit the files to `main`. If the browser skips the hidden `.nojekyll` file, use **Add file → Create new file**, name it `.nojekyll`, and commit it with a blank line for its contents. The same files can also be committed with GitHub Desktop.
4. Go to **Settings → Pages → Build and deployment**. Set **Source** to **Deploy from a branch**, then choose **main** and **/(root)**. Click **Save**. The Pages URL will appear once the deployment succeeds, usually `https://YOUR-USERNAME.github.io/shift-happens/`.
5. Open the Pages URL and connect with the private pairing code. Run the smoke test below before logging real activity.

## 3. Install on George's iPhone

1. Open the **GitHub Pages URL** in Safari.
2. Tap **Share → Add to Home Screen**. Enable **Open as Web App** if shown, then tap **Add**.
3. Open **Shift Happens** from its new Home Screen icon. Enter the private pairing code there. Enter the **/exec URL** too if it was left blank in `config.js`. Pair in the installed app even if Safari already opened the site, since the Home Screen app may keep its own browser storage.

### First live smoke test

- Start a test shift with an odometer, wait for **Saved to Google Sheets**, and confirm there is a new **Shifts** row.
- Quit the Home Screen app completely. Reopen it and verify the active shift and starting odometer return.
- Add a progress checkpoint and confirm the **Shifts**, **Checkpoints**, and **Earnings** tabs reflect it. Enter the current daily Uber earnings total each time. The new daily total replaces the earlier one.
- End the shift, start another, and finalize the day. Confirm the time between shifts is excluded. To remove the example, delete only the test rows from **Shifts**, **Earnings**, and **Checkpoints**, then tap **Refresh**.

## What is saved

A confirmed save writes to the Sheet. On launch and return to the foreground the app reads the Sheet again. Changes made directly in the Sheet appear on **Refresh**. An unconfirmed entry is held on the phone and retried when the app can connect. A small save receipt in the Sheet prevents duplicates if a successful write loses its network response. Unsaved form fields are temporary. When the phone is offline, a queued entry still needs to reach Google Sheets before it is available elsewhere.

- **Shifts** holds the starting and latest odometer and time, status (`active` or `ended`), and the rate used for that shift. An overnight shift belongs to its starting day.
- **Earnings** holds one cumulative Uber Driver earnings total per day and its `open` or `final` status. Weekly totals run Monday through Sunday and, like monthly totals, include finalized days only.
- **Settings** holds the fuel price, MPG, maintenance, and extra-mileage depreciation. Updates apply to new shifts. The existing shift rates stay fixed.
- **Checkpoints** keeps a record of in-shift updates. It is a reference log. Edit **Shifts** or **Earnings** to correct the current totals.
- **Save receipts** is a hidden tab used to recognize retries. Keep it intact.

Use regular numbers for odometers and earnings, `YYYY-MM-DD` for day labels, and the same ISO timestamp format as the app for time corrections. Keep the tab names, headers, and generated IDs. When sorting rows, sort the whole table to keep the cells together.

## Publishing updates

- **Phone interface** — replace the changed app files in the GitHub repository and commit to `main`. Keep your configured `config.js` when it has no requested changes. If updating the offline app shell, bump the cache version in `sw.js`. George can keep the same Home Screen icon.
- **Google backend** — if an update changes `google/Code.gs`, paste the new code into Apps Script and save it. Then go to **Deploy → Manage deployments → Edit**, select **New version**, and deploy the existing web app. This keeps its **/exec URL**. For ordinary gas and cost updates, edit **Settings** in the Sheet directly.

If pairing fails, make sure you used an **/exec** URL rather than **/dev**, verify the deployment's **Anyone** access, and check that the Google Sheets API service was added. Google redirects web app responses to a separate Google domain, so the phone needs network access to both Google endpoints.
