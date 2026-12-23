# The Corner Factory: Time Tracking privacy policy

The Corner Factory SA provides The Corner Factory: Time Tracking browser extension. You choose the Forge server that receives your time entries.

## Data used to track time

When you view a GitHub issue with a connected server that supports teammate tracking, the extension sends the repository owner, repository name, issue number and your employee identifier to that server. It repeats the check about once a minute while the tab is visible. People with project access can see the names of teammates tracking that issue. The lookup returns no hours, start times or descriptions.

The extension reads your current timer, user identifier and accessible projects and categories from that server. When you start or edit a timer from the toolbar, it sends the timer details you save, such as the project, description, tags and billable status. If you create a project or tag in the popup, the extension sends its name to your Forge server. When you start a timer from GitHub, the task includes the repository name, issue number and issue title. The extension also sends timer actions and the current entry's revision so the server can apply changes to the correct entry.

Your browser uses your existing Forge sign-in cookie to authenticate requests to your chosen server. The extension periodically asks that server whether a timer is running so it can update the toolbar icon.

## Storage and sharing

When a site requests a connection, the extension records the site's address and a short-lived request identifier in your browser so you can review the site before granting access. The requesting page receives only the request identifier. After you confirm, the extension checks your Forge session on that site and saves the verified server address. Project preferences are also saved in your browser. Timer requests go to the Forge server you choose. The extension includes no advertising or analytics service. Your Forge server operator manages stored time entries and access to them.

On supported sites, the popup reads your last completed task and favorites. Starring or unstarring sends the description, project, tag and billing choice to your Forge server for your employee account. The extension does not expose these shortcuts to GitHub.

The popup saves unfinished timer details in your browser so you can recover them when you reopen it. It keeps drafts separate for each site and account. The GitHub integration cannot read these drafts.

A site can ask whether the extension is connected to its own time tracking endpoint. It receives only a yes or no answer. The extension checks this in your browser without sending a request to your Forge server or sharing the address of any other site.

## Your controls

Choose Settings, then Disconnect to remove the saved connection, its project preferences and any local drafts for that site. To review or delete entries already saved in Forge, use that service or contact the organization that operates it.

For questions about the extension, [contact The Corner Factory](https://the-corner.swiss/contact).
