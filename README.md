# GetRestaurantLeads MCP Server

Official Model Context Protocol (MCP) documentation and zero-dependency Node.js 20+ stdio bridge for **[GetRestaurantLeads](https://getrestaurantleads.com)** — US pre-opening restaurant, bar, and cafe B2B sales-leads database built from **88 official US state and municipal government open-data feeds across 27 US jurisdictions (26 states + DC)** (`TX, NY, FL, CA, IL, WA, OR, MA, PA, DC, CT, CO, NC, MD, OH, MO, VA, TN, KY, MI, DE, AZ, GA, NV, NJ, IN, WI`).

- **Hosted Streamable HTTP Endpoint**: `https://getrestaurantleads.com/api/mcp`
- **Hosted MCP Guide**: `https://getrestaurantleads.com/mcp`
- **REST API & 18-Column CSV Docs**: `https://getrestaurantleads.com/developers`
- **OpenAPI 3.1 Specification**: `https://getrestaurantleads.com/openapi.json`

Before importing a list, [compare owner, phone and seating coverage by market](https://getrestaurantleads.com/restaurant-database#field-coverage) and [download the masked sample CSV](https://getrestaurantleads.com/data/sample.csv). Each row represents a filing. An owner or permittee can be a company or manager, and a capacity value can represent a license tier. Check the [source directory](https://getrestaurantleads.com/coverage#sources) and [current plans](https://getrestaurantleads.com/#pricing) before quoting coverage or price.

### Check a sales territory

Use `get_state_coverage` for state totals and `get_national_openings_stats` for the filing mix. Check the relevant guide before estimating how many prospects you can contact.

- Compare Wake County phone coverage with Charlotte and Durham build-out permits in [North Carolina restaurant leads](https://getrestaurantleads.com/states/north-carolina).
- Check phone coverage and the limits of the pending category in [liquor license leads by state](https://getrestaurantleads.com/liquor-license-leads).
- Review Caterer and Sunday filings in [new Missouri ATC liquor licenses](https://getrestaurantleads.com/states/missouri) before planning sales visits.

---

## Hosted Streamable HTTP (Recommended — Zero Install, $0)

All **5 read-only tools** are free and anonymous — no API key, account, or header is required:

```text
https://getrestaurantleads.com/api/mcp
```

### Verify Live Immediately (`curl`)

List all 5 tools:

```sh
curl -sS 'https://getrestaurantleads.com/api/mcp' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Search masked Texas full-service restaurant previews:

```sh
curl -sS 'https://getrestaurantleads.com/api/mcp' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_restaurant_leads","arguments":{"state":"TX","venue_type":"full_service","limit":5}}}'
```

---

## Available MCP Tools (5 Free Anonymous Read-Only Tools)

See [`catalog.json`](./catalog.json) for machine-readable parameter definitions.

| Tool | Auth & Cost | Parameters | What It Returns |
|---|---|---|---|
| `search_restaurant_leads` | Anonymous ($0) | `state?`, `venue_type?`, `q?`, `limit?` (1–25) | Masked public preview leads (street house numbers masked; owner/phone/mailing/legal entity redacted). |
| `get_state_coverage` | Anonymous ($0) | `state` (required, e.g. `TX`, `FL`, `CA`) | Official agencies, official government source feeds, sync cadence, pre-opening lead-time window, top cities & live counts. |
| `get_national_openings_stats` | Anonymous ($0) | None | Live 27-jurisdiction totals, pre-opening signal counts, venue category shares, and filing signal mix. |
| `list_official_feeds` | Anonymous ($0) | `state?` (optional) | Static directory of all 88 official US state & municipal government open-data feeds with portal URLs. |
| `get_pricing_and_csv_schema` | Anonymous ($0) | None | $29/mo ($240/yr) or $69/mo ($588/yr), billing and refund terms & full 18-column CSV dictionary. |

---

## Active subscriber tools

Create an API key in the [workspace](https://getrestaurantleads.com/app). Set `GETRESTAURANTLEADS_API_KEY` in the stdio client's environment, or send `Authorization: Bearer <key>` or `X-API-Key: <key>` to the hosted endpoint. The bridge sends the key only to the production MCP endpoint and rejects redirects.

Authenticated `tools/list` includes `search_unmasked_leads` and `get_lead_details`. The original anonymous tools retain their masked preview contract. Unmasked rows share the monthly allowance with [paid REST](https://getrestaurantleads.com/developers), CSV exports, daily alerts, and (All States plans) webhooks.

## Connect 6 AI Clients

### 1. Claude Desktop
In **Settings → Connectors → Add custom connector**, enter `https://getrestaurantleads.com/api/mcp` with no authentication. For local `claude_desktop_config.json` stdio mode:

```json
{
  "mcpServers": {
    "getrestaurantleads": {
      "command": "node",
      "args": ["/absolute/path/to/getrestaurantleads-mcp/src/index.mjs"],
      "env": {
        "GETRESTAURANTLEADS_MCP_URL": "https://getrestaurantleads.com/api/mcp"
      }
    }
  }
}
```

### 2. Claude Code

```sh
claude mcp add --transport http getrestaurantleads https://getrestaurantleads.com/api/mcp
```

### 3. ChatGPT (Custom MCP Connector)
In **Settings → Apps & Connectors → Create** (Developer Mode):
- **URL**: `https://getrestaurantleads.com/api/mcp`
- **Transport**: Streamable HTTP
- **Authentication**: None

### 4. Cursor
Add to `~/.cursor/mcp.json` or `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "getrestaurantleads": {
      "url": "https://getrestaurantleads.com/api/mcp"
    }
  }
}
```

### 5. OpenAI Codex

```sh
codex mcp add getrestaurantleads --url https://getrestaurantleads.com/api/mcp
```

### 6. VS Code (GitHub Copilot)
Add to your workspace `.vscode/mcp.json`:

```json
{
  "servers": {
    "getrestaurantleads": {
      "type": "http",
      "url": "https://getrestaurantleads.com/api/mcp"
    }
  }
}
```

Any other Streamable HTTP MCP client or custom agent can connect directly to `https://getrestaurantleads.com/api/mcp` with no auth headers.

---

## Local Stdio Bridge (Node.js 20+, Zero Dependencies)

```sh
git clone https://github.com/getrestaurantleads/getrestaurantleads-mcp.git
cd getrestaurantleads-mcp
node ./src/index.mjs
```

Environment variables:
- `GETRESTAURANTLEADS_MCP_URL` *(optional)*: Defaults to `https://getrestaurantleads.com/api/mcp` (accepts `https://` or `http://localhost` / `http://127.0.0.1` for local development).

Run the built-in test suite:

```sh
node --test ./test/bridge.test.mjs
```

---

## Transparent Pricing: Free MCP vs Paid 18-Column CSV

| Plan | Price | Access | What You Get |
|---|---|---|---|
| **Anonymous MCP & Public API** | $0 | Always free | 5 read-only MCP tools, up to 25 masked rows per MCP search or 50 via REST /api/leads, live 27-jurisdiction stats and the 88-feed directory. |
| **Single State Feed** | $29/mo ($240/yr) | Active subscription | Pick one covered jurisdiction. 5,000 rows per UTC month across CSV, REST, MCP, and daily alerts. |
| **All 27 US Jurisdictions** | $69/mo ($588/yr) | Active subscription | Access across all covered jurisdictions. 25,000 rows per UTC month across CSV, REST, MCP, daily alerts, and outbound webhooks. |

Verify your email on a free account to unlock 15 full leads per UTC month. No card required. Stripe charges you at checkout for paid plans. You can immediately search all historical records in your coverage area and use your monthly row allowance. The Monday digest automatically emails up to 1,000 new matching filings in a CSV on active paid plans. It skips previously exported or delivered records and uses no monthly rows, even when your balance is zero. 7-day full refund policy. Request a full refund within 7 days of your first paid charge.

27 US jurisdictions (26 states + DC) and 88 official government feeds. Statewide feeds in 15 states, districtwide coverage in DC, and selected metros or counties in 11 states. 64 feeds refresh daily (48 Tier 1 intraday + 16 Tier 2A daily), and 24 feeds refresh on weekly or monthly cycles (11 Tier 2B weekly + 13 Tier 3 monthly/bulk). Counts represent government agency filings deduplicated by source_id + external_id. Active launch signals reflect filing milestones. Several filings can refer to the same venue, and a filing alone does not establish an opening date. The 18-column CSV provides feed-level provenance. Each row includes a Source feed key linked through the coverage directory to an official portal, plus filing type, status and filing date where published.

## Machine-Readable Discovery & Public Data Files

- **MCP Server Card**: `https://getrestaurantleads.com/.well-known/mcp/server-card.json`
- **RFC 9727 API Catalog**: `https://getrestaurantleads.com/.well-known/api-catalog`
- **Agent Skills Index**: `https://getrestaurantleads.com/.well-known/agent-skills/index.json` (`https://getrestaurantleads.com/getrestaurantleads-skill.md`)
- **Agent Quickstart & Full Docs**: `https://getrestaurantleads.com/agents.md` · `https://getrestaurantleads.com/llms.txt` · `https://getrestaurantleads.com/llms-full.txt`
- **OpenAPI 3.1 & Public Data**: `https://getrestaurantleads.com/openapi.json` · `https://getrestaurantleads.com/data/summary.json` · `https://getrestaurantleads.com/data/row.schema.json` · `https://getrestaurantleads.com/data/sample.csv`

## B2B Commercial Intelligence & Non-FCRA Notice

GetRestaurantLeads aggregates strictly publicly published US state and municipal government open-data filings (sales-tax permits, liquor license applications, plan reviews, ownership transfers, and food-service registries). It is strictly a B2B commercial market-intelligence directory and is **not** a consumer reporting agency under the Fair Credit Reporting Act (FCRA).
