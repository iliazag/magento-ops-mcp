# magento-ops-mcp

Ask Claude about your Magento 2 or Adobe Commerce store: "Which orders are on hold?", "What's in order 000000017?", "What's running low?"

This is an [MCP](https://modelcontextprotocol.io) server that talks to the store through Magento's REST API. It installs nothing in Magento, only ever reads, and masks customers' contact details.

<img src="docs/demo.gif" width="600" alt="Claude Desktop answering which Magento orders are on hold, which pending orders are over a week old, and what is low on stock">

> Early version. It has three tools so far. Sales reports, catalog checks and customer search come next.

## Tools

| Tool | What it answers |
| --- | --- |
| `search_orders` | Orders by status, date range, customer email or order number |
| `get_order` | One order: items, totals, payment, shipments with tracking, comments |
| `low_stock` | Products at or below a threshold. Uses salable quantity (stock minus what open orders have reserved) when the store has multi-source inventory, and raw stock otherwise |

## Set up

You need Node.js 20 or later.

### 1. Create an Integration in Magento

In the Admin, go to **System > Extensions > Integrations** and add one. On the **API** tab choose **Custom** and tick only:

- Sales > Operations > Orders > Actions > **View**
- Sales > Operations > **Shipments**
- Catalog > Inventory > **Products**
- Stores > Inventory > **Sources** and **Sales Stock** (only on stores with multi-source inventory)

If ticking an entry also ticks others below it, such as Edit Sources, untick those.

Save it, choose **Activate**, and keep the four values it shows.

### 2. Build the server

```sh
git clone https://github.com/iliazag/magento-ops-mcp && cd magento-ops-mcp
npm install
npm run build
```

### 3. Add it to Claude Desktop

Open **Settings > Developer > Edit Config** and add:

```json
{
  "mcpServers": {
    "magento": {
      "command": "node",
      "args": ["/full/path/to/magento-ops-mcp/dist/index.js"],
      "env": {
        "MAGENTO_BASE_URL": "https://store.example.com",
        "MAGENTO_CONSUMER_KEY": "...",
        "MAGENTO_CONSUMER_SECRET": "...",
        "MAGENTO_ACCESS_TOKEN": "...",
        "MAGENTO_ACCESS_TOKEN_SECRET": "..."
      }
    }
  }
}
```

### Settings

| Variable | Default | |
| --- | --- | --- |
| `MAGENTO_BASE_URL` | required | The store's address, without `/rest` |
| `MAGENTO_ACCESS_TOKEN` | required | On its own it is sent as a bearer token, which Magento 2.4.4 and later refuse unless you allow it under Stores > Configuration > Services > OAuth |
| `MAGENTO_CONSUMER_KEY`, `MAGENTO_CONSUMER_SECRET`, `MAGENTO_ACCESS_TOKEN_SECRET` | | Set all three to sign requests with OAuth 1.0, which works with Magento's default settings |
| `MAGENTO_STORE_CODE` | `all` | Store view used for API calls |
| `MAGENTO_WEBSITE_CODE` | `base` | Website whose stock `low_stock` checks |
| `MAGENTO_SHOW_PII` | `false` | `true` turns masking off |

## Security

- **It can only read.** The Magento client has no way to send anything except a GET request. This matters because Magento has no read-only permission for products, stock or shipments: the permission to view products also allows changing and deleting them, for example. Treat the Integration's credentials as able to write, and keep them out of anything else.
- **Contact details are masked.** Emails, phone numbers and street addresses are partly hidden, including inside order comments. Customer names, cities and postcodes are shown.
- **Credentials stay in the environment.** They are never logged or put in a tool's output or error messages, and the client refuses redirects so they can't be forwarded elsewhere.
- **The store is protected from a chatty assistant.** At most four requests run at once, result sizes are capped, and failed requests back off before retrying.

## Develop

```sh
npm test            # uses recorded responses, needs no store
npm run typecheck
```

[docker/README.md](docker/README.md) starts a real Magento with sample data to try the tools on.

## License

MIT
