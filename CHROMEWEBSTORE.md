# Time Tracking store notes

Updated 2026-12-16. The connection check is unreleased. The manifest remains at `0.0.0.2` (`0.0.1-rc.1`).

## Connection status

Connected Forge sites can hide the connection button. After disconnecting, return to Time Tracking to connect again.

## Permissions and data use

The check reads the saved endpoint from local extension storage and checks the existing site permission. Only the requesting site can check its own connection. It receives a yes or no answer. The check requires no additional permissions, makes no network requests and stores no new data. See the [privacy policy](docs/time-tracking/privacy-policy.md).

The extension popup and icons are unchanged. If a listing screenshot shows the website after pairing, it should show the tracker without the connection button.
