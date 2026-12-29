# SETI Meet Companion

This Chrome extension uses your signed-in SETI tab and Google Meet's visible captions. It works with SETI's existing channels and chat API. No server update or additional transcription service is necessary.

## Connect a meeting

1. Unzip the download. Open chrome://extensions, turn on Developer mode, click Load unpacked and select the folder containing manifest.json. Pin SETI Meet Companion.
2. Open the desired agent's chat in your trusted SETI web app. Click the extension icon. Confirm the host and agent in the companion.
3. In the same browser profile, join a Google Meet call and turn on captions. Click the extension icon on the meeting tab. Check the meeting code.
4. Choose when to respond. Get permission from participants before sharing. Check the consent box and click Start sharing. Leave both tabs and the companion window open.
5. Check that the first spoken sentence appears under Captions. Ask a private question to flush the latest lines. Check the answer in the companion or in SETI.
6. Save text if you want a local copy. Finish sends any unsent lines, asks for a recap if checked and removes the temporary channel. Recaps appear in SETI chat.

## What gets shared

- Only the two tabs you click are needed. The extension requests temporary activeTab access, scripting and session storage. It never requests audio, camera, cookies or access to all sites.
- The extension reads the agent list and new replies from the selected chat. Anyone seeing the companion can read them. Share only your presentation tab if the conversation is private.
- Captions are external channel data. People in the meeting could say misleading things. Use a dedicated agent with minimal permissions. Review actions before allowing them.
- Quiet mode submits batches about every 45 seconds. SETI holds them for the next message. Live mode requests a wake on each batch, requires agent updates set to Wake and can incur model usage. SETI can defer updates when busy or rate limited. A routed batch is not proof the model processed it.
- Questions are regular SETI messages. The companion displays new agent messages, including replies to other work in that chat. It does not post to Meet.
- The extension keeps the transcript and a temporary webhook secret in Chrome session storage during capture. Closing the companion stops sampling. Click the extension again to recover paused in the same browser session. Finish or discard before restarting Chrome. If cleanup fails, remove the temporary Meet channel in SETI. Removing a channel does not erase existing agent history or audit records.

## Limits

This is a preview. The caption reader samples visible rows about once a second. It recognizes English and Turkish caption regions and some legacy layouts. Browser throttling, short lines, revisions and Google layout changes can cause gaps, duplication or speaker errors. If speech does not appear, pause sharing. The transcript is a working aid.

Run `node chrome/ledger.test.js` from the repository root to test caption batching, privacy boundaries and retries.

## Meet Companion mod

On builds that include the mod, enable Meet Companion in Settings, Mods. If disabled, the extension waits for you to enable it. Older servers use a temporary generic channel. Start a new session to pick up the mod. Open Settings, Meet Companion for the agent, last caption time and Stop sharing. Stopping here blocks new deliveries and the extension closes the session on its next check. Previously delivered messages remain in Seti.

The extension uses the app's default and Calm theme stylesheets and copies the active tab's colors at setup. The bundled Instrument Sans and Source Serif 4 fonts and Lucide icons include their licenses in assets.
