# Casebook for Google Scholar

A Chrome extension for bookmarking cases from Google Scholar into your own hierarchy of topics.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select the `extension` folder.
3. Reload any Google Scholar tabs that were already open.

Keep the folder where it is: Chrome runs the extension from it.

## Use

- **Search results**: each case has an **Add to topic** button beside Save and Cite. Articles don't get one.
- **Case page**: the same button stays in the bottom-right corner as you read.
- **Picker**: tick one or more topics, or type a new name and press Enter. `Patents > Eligibility > Abstract ideas` creates all three levels. Notes save as you type.
- **Library**: click the toolbar icon to open it beside the page. Drag cases and topics to rearrange them. Hold Ctrl or Alt (Option on a Mac) while dropping a case to file it in both places.

Deleting a topic never deletes cases. Any left without a topic move to **Unfiled**.

## Data

Everything is stored in this Chrome profile and sent nowhere. It does not sync between computers, and removing the extension erases it. Use **Export** for backups and **Import** to restore or merge one.

Only `scholar.google.com` is covered, not country versions such as `scholar.google.co.uk`.

## Develop

    npm test                # data model
    npm install             # once, for Playwright
    npx playwright install chromium
    npm run test:browser    # the extension in Chromium, on stand-in Scholar pages

If Scholar changes its page layout, the selectors to update are all in `extension/scholar.js`.
