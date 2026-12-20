# Test Time Tracking locally

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select the repository’s **`time-tracking/`** folder containing [manifest.json](./manifest.json). Skip `dist/time-tracking/`.
3. Verify the extension ID is `hlhbbgmbfabhkeijojpahcfnkehdjagl`. Disable any other Time Tracking copies while testing.
4. In the same Chrome profile, sign in to Forge with your own active employee account. End any impersonation session first.
5. Open [Time Tracking on the local site](https://the-corner-factory.localhost/internal/time-tracker). Reload the page if it was already open.
6. Click **Connect browser extension**, verify the site address, then click **Connect**. Allow site access if prompted and choose **Return to Forge**.

Open the toolbar popup. You should see the timer and project picker. After editing extension files, click **Reload** on the extension card in `chrome://extensions`, then refresh the Forge tab.

## Troubleshooting

The [Chrome Web Store package](../README.md#package-for-the-chrome-web-store) omits the manifest key. Loading the extracted ZIP gives Chrome a path-dependent ID that Forge does not recognize. If the ID differs from the one above, disable the extracted copy and load the source folder.

- **Install or update Forge Time Tracking** means the page received no pairing response from a recognized extension. Check the ID, enabled state and Chrome profile, then reload the page.
- **Forge denied access (403)** means the server rejected the request. Check the ID first, then verify your employee access and that you are signed in directly.
- **401 Unauthorized** means Forge could not authenticate the session. Sign in again in the same profile and retry.
