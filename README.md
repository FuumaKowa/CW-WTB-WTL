# NHC staff workflow

[Open the original app and code in GitHub Codespaces](https://codespaces.new/FuumaKowa/CW-WTB-WTL/tree/staff-workflow?quickstart=1)

Sign in and choose **Create codespace** or resume an existing one on the shared branch. Codespaces uses your GitHub quota. Keep the demo port private. If the preview does not appear, open **Ports** and choose **Open in Browser** for **3060**.

## Try the demo

1. On the original dashboard choose **Open Aina’s guided demo**. Check the fictional WhatsApp messages and select **Register Aina’s demo rental**.
2. Check the WTL details and select **Prepare demo materials**. The demo runs the Stage 2 workflow with simulated files, accounts, listing data and renderers.
3. Choose **Fill practice review**, review the draft, choose **Approved** and **Save creative review**.
4. Choose **Fill practice publication**, select **Published** and **Save publication record**. Refresh to verify the saved record.

The demo runs the original local web app and SQLite backend in your own codespace. No live messaging or Google accounts are configured. Use fictional data only. Reloading the browser preserves records. Restarting the server, including after server code changes, creates a fresh demo case.

## Edit the code

In the editor open **CW WTB WTL**. The interface is in `web/`, the backend in `src/` and the training controls in `demo/`. Save web changes and reload the preview. Node watches backend imports for changes. Use **Source Control** to create your own working branch, commit, publish and open a pull request into `staff-workflow`.

Run tests in the Codespaces terminal.

```bash
cd "CW WTB WTL"
npm test
```

If startup fails, check `var/demo/launcher.log` inside that folder. To launch manually when port 3060 is free, use `node demo/server.js` there. Stop the codespace when done.
