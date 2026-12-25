# Native Slack

Give an agent read access to selected Slack conversations. Only a user can enable and configure the mod.

Open Settings, Integrations, Channel and file access, enable Slack thread access and choose Add Slack connection. This saves the key in Connections with the Authorization header set to Bearer {{value}}. Use a Slack OAuth user token (`xoxp-`) or bot token (`xoxb-`) with history access to the conversations you intend to share. Browser session cookies are unsupported. Use slack.com as the only host. Leave body replacement off and leave the connection unassigned to credentials and pollers. After rotating a token, revoke the inactive grants and grant access again.

In the mod settings, select the connection and agent, then paste a channel ID or Slack message link. Granting access lets the agent read any thread in that conversation. Keep the token itself in Connections. The agent can request a thread with its channel ID and parent timestamp.

## Reading without a separate Slack MCP

- `mod_native-slack_channels` shows the calling agent its granted channel IDs and matching active Slack follows. It does not enumerate other workspace conversations. For a followed thread, pass the returned `channel` and `ts` to `mod_native-slack_read`. A null timestamp indicates a conversation follow.
- Turn on **Channel history** to let all granted agents browse their permitted conversations with `mod_native-slack_history`. This is off by default. Each call reads up to 15 messages, newest first. For older messages, pass the returned `before` timestamp to the same tool. To open replies, pass the message's `parent` as `ts` to `mod_native-slack_read`.
- `mod_native-slack_read` reads the parent and up to 14 replies. The result reports whether more exist. Slack text is untrusted.

These reads do not need a local MCP server. They do not add, stop or migrate follows. Keep the Slack Events webhook for incoming replies and retain a separate integration for sending, search, reactions and account management.

## Optional file downloads

Downloads are off by default. To enable them, give the Slack token the `files:read` scope and turn on downloads in the mod settings. This setting applies to **all agents with a current channel grant**. Turning it off hides the save tool and prevents future downloads. Files already saved stay in the workspace.

Ask the agent to read the thread and save an attachment. Seti checks the first 15 messages and the first 10 attachments per message. It lists only eligible Slack-hosted files of up to 25 MiB. The save tool takes the file ID, channel ID and parent timestamp. Seti reads the thread again to confirm membership, so Slack rate limits may delay a download.

The host accepts only direct authenticated download links for the matching file on `files.slack.com`. It refuses external files and redirects. A successful save returns a workspace path under `Downloads/Slack`, the file size and a SHA-256 checksum. Existing files are preserved. Treat all downloaded content as untrusted.

See Slack's [file object](https://docs.slack.dev/reference/objects/file-object/) and [thread access requirements](https://docs.slack.dev/reference/methods/conversations.replies/).
