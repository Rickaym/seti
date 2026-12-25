# Native Slack

Give an agent read access to selected Slack conversations. Only a user can enable and configure the mod.

Create a dedicated connection in Settings, Connections for slack.com with the Authorization header set to Bearer {{value}}. Use a Slack token with access to the conversations you intend to share. Use slack.com as the only host. Leave body replacement off and leave the connection unassigned to credentials and pollers. After rotating a token, revoke the inactive grants and grant access again.

In the mod settings, select the connection and agent, then paste a channel ID or Slack message link. Granting access lets the agent read any thread in that conversation. Keep the token itself in Connections. The agent can request a thread with its channel ID and parent timestamp. Sending messages and following replies use the existing Slack integration.
