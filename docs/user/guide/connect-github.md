# Connect GitHub

English | [中文](connect-github.zh.md)

Settings → **Connectors** → **GitHub** signs the GitHub CLI (`gh`) in to your GitHub account. Once it is connected, you can ask the agent in chat to commit, push a branch, open a pull request, or read an issue, and it uses that account. The token stays in the GitHub CLI's own credential store; SQUID does not keep a copy and never shows it to the model.

## Before you start

Install the [GitHub CLI](https://cli.github.com) on the machine that runs SQUID. If it is missing, the card says **GitHub CLI not found** and links to the installers; install it, then choose **Check again**.

If you already signed `gh` in from a terminal, the card shows **Connected as @your-login** and there is nothing else to do.

## Connect with a code

1. Open **Settings → Connectors** and choose **Connect** on the GitHub card.
2. The card shows a one-time code such as `ABCD-1234`. Choose **Copy**, then **Open github.com/login/device**.
3. On GitHub, paste the code and authorize **GitHub CLI**.
4. Back in SQUID, the card shows **Connected as @your-login**.

The code expires after 15 minutes; if it does, choose **Connect** again. **Cancel** stops a sign-in you no longer want.

## Connect with a token

1. Choose **Use a token**, then **Create a token**. GitHub opens its token page with the `repo`, `read:org`, and `workflow` scopes selected.
2. Create the token and copy it.
3. Paste it into the field and choose **Save**.

If GitHub refuses the token, the card shows GitHub's message; check that the token has not expired and has the listed scopes.

## Work with GitHub from chat

Ask for the result you want, for example:

> Commit the changes in `src/` with a short message, push them to a new branch, and open a pull request.

The agent runs `git` and `gh` in the workspace through its shell tool, so the usual approval rules apply. It reports the pull request or issue URL that GitHub returns. If the GitHub CLI is signed out, the agent asks you to connect it here instead of asking for a token in chat.

## Disconnect

Choose **Disconnect** on the card and confirm. This signs the GitHub CLI out on this machine, for SQUID and for any terminal that uses `gh`. You can also revoke the authorization on GitHub under **Settings → Applications**.

## Privacy

Opening the Connectors page reads the CLI's local configuration only; it does not contact GitHub. GitHub is contacted when you connect, when you disconnect, and when the agent runs a `git` or `gh` command that needs it.

## Configuration

The Host entry `@squidharness/squid-api-github-connector` accepts the GitHub CLI executable (`command`), the command deadline (`timeoutMs`), how long a code sign-in waits (`loginTimeoutMs`), and the requested scopes (`loginScopes`). The [package README](../../../packages/api/github-connector/README.md#configuration) lists the defaults.
