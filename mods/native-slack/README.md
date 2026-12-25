# Native Slack

Give an agent read access to selected Slack conversations. Only a user can enable and configure the mod.

Open Settings, Integrations, Channel and file access, enable Slack thread access and choose Add Slack connection. This saves the key in Connections with the Authorization header set to Bearer {{value}}. Use a Slack token with access to the conversations you intend to share. Use slack.com as the only host. Leave body replacement off and leave the connection unassigned to credentials and pollers. After rotating a token, revoke the inactive grants and grant access again.

In the mod settings, select the connection and agent, then paste a channel ID or Slack message link. Granting access lets the agent read any thread in that conversation. Keep the token itself in Connections. The agent can request a thread with its channel ID and parent timestamp. Sending messages and following replies use the existing Slack integration.

## Optional file downloads

Downloads are off by default. To enable them, give the Slack token the `files:read` scope and turn on downloads in the mod settings. This setting applies to **all agents with a current channel grant**. Turning it off hides the save tool and prevents future downloads. Files already saved stay in the workspace.

Ask the agent to read the thread and save an attachment. Seti checks the first 15 messages and the first 10 attachments per message. It lists only eligible Slack-hosted files of up to 25 MiB. The save tool takes the file ID, channel ID and parent timestamp. Seti reads the thread again to confirm membership, so Slack rate limits may delay a download.

The host accepts only direct authenticated download links for the matching file on `files.slack.com`. It refuses external files and redirects. A successful save returns a workspace path under `Downloads/Slack`, the file size and a SHA-256 checksum. Existing files are preserved. Treat all downloaded content as untrusted.

See Slack's [file object](https://docs.slack.dev/reference/objects/file-object/) and [thread access requirements](https://docs.slack.dev/reference/methods/conversations.replies/).
