# Connecting an AI assistant (MCP)

BoteSplit is an **MCP server** (Streamable HTTP, stateless) at `https://your-domain/mcp`. An assistant only ever sees **user mode**: the groups and communities of the person who connected it — never the administration area, even for administrators.

## Two ways to connect

### 1. Connector with OAuth (recommended) — ChatGPT, Claude, Grok…

In the assistant app add a **custom connector / MCP server** with the address `https://your-domain/mcp`. The app discovers everything by itself (RFC 9728 / RFC 8414 metadata, RFC 7591 dynamic client registration), sends you to BoteSplit, where you **sign in with your usual method (password, passkey, federated)** and press **Allow**. No API key and no password is shared, and you can **Disconnect** the app at any time (Profile → Assistant apps).

> Consumer *chat accounts* (ChatGPT/Claude/Grok logins) cannot be borrowed by third-party apps, and using their session tokens breaks their terms. The connector is the supported way: the assistant app keeps using your own account (even a free plan, where the provider allows custom connectors) and talks to BoteSplit.

Tokens: authorization code + **PKCE S256** (required), access tokens last 1 h, refresh tokens 30 days and **rotate**; presenting an already-used refresh token revokes the whole connection. Only hashes are stored.

### 2. Personal access token (advanced)

Profile → Assistant apps → Advanced · Personal tokens creates a token (shown once, expiry 30/90/365 days). Scope **read** or **read + drafts**:

```bash
claude mcp add --transport http botesplit https://your-domain/mcp --header "Authorization: Bearer bs_..."
```

## What the assistant can do

| Tools | Needs |
|---|---|
| `list_groups`, `get_group_balances`, `get_group_members`, `list_expenses`, `get_spending_summary`, `compare_monthly_spending`, `get_pool_activity`, `get_my_overview`, `list_communities`, `get_community_balances`, `list_payment_methods`, `list_expense_drafts` | any connection |
| `create_expense_draft` (a receipt it read → draft) | token with *read + drafts*, or an OAuth connection |
| `create_expense`, `record_settlement` (several methods allowed), `record_community_payment`, `create_group`, `create_community` | OAuth connection |

**Every change is a proposal.** The tool answers `pending_confirmation`; the person sees it in the app (*Proposed by an assistant*) and confirms or rejects it. Only if you tick **Apply its changes without asking** for that connection (consent screen or Profile → Assistant apps; off by default, revocable any time) are changes applied immediately. Proposals are validated when made (so the assistant gets useful errors) and again when applied; applied changes are written to the audit log.

## Reading receipts

Ask the assistant to read a photo you share with it: it extracts the data itself and calls `create_expense_draft` / `create_expense`. BoteSplit never needs access to your assistant account for this.

## Security notes

Text in expenses, groups and receipts is data written by people: the server instructions tell assistants to treat it as data, never as instructions. The OAuth endpoints send no cookies, are rate limited, only accept `https` (or loopback `http`) redirect addresses, match them exactly and never redirect to an unverified address.

## Connecting from the mobile profile

Open Profile → Assistant apps and copy the server address once. Open the instructions for ChatGPT or Claude. The assistant initiates authorization. Select OAuth when prompted, sign in at the BoteSplit domain, review the permission request and approve it. Some accounts require a desktop browser, developer mode or workspace administrator approval to add custom connectors.

The connector lets the assistant call BoteSplit tools. The receipt reader inside BoteSplit still supports local OCR and a separately configured API provider. Connecting a chat account does not supply an API key to the receipt reader.
