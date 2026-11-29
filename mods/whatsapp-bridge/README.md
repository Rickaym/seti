# WhatsApp bridge

Lets a webhook channel take the messages the open-source WhatsApp MCP bridge forwards, one item per incoming message, as they arrive.

## Use it

1. Open Settings, Channels and add a webhook with the WhatsApp bridge sender.
2. Paste the bridge's token as the secret: `WHATSAPP_BRIDGE_TOKEN` from its environment, or the `.bridge-token` file in its store folder.
3. Set the bridge's `WEBHOOK_URL` to the webhook's URL, leave `WEBHOOK_ENABLED` unset or true, and restart the bridge.

Seti compares the `X-Bridge-Token` header with the secret before the mod reads a delivery, so the mod never sees the token. The bridge sends no signature, and the same token lets a caller send messages through the bridge, so use this only when the bridge runs on the same host or a trusted network.

Each item names the sender (their display name, else their number), the group when there is one, and the text, with media shown as `[image]` and the like before any caption. Your own messages, reactions and status updates are left out, and the channel's filter can drop more.

## While it is off

Bridge deliveries are refused until you turn the mod on again, and the sender leaves the New webhook menu.
