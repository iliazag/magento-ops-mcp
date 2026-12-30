# Local Magento test store

Magento Open Source 2.4.8 with multi-source inventory, Magento's sample catalog, 35 extra orders in different states and ages, three products with catalog mistakes to find, and an Integration limited to what the tools need. It builds from Magento's public GitHub repositories, so you don't need Adobe Marketplace keys.

You need Docker with about 4 GB of memory and 10 GB of disk space.

```sh
cd docker
docker compose up -d --build
docker compose logs -f magento    # wait for "Ready", a few minutes the first time
```

Then save the credentials and check the API:

```sh
docker compose exec -T magento cat /state/integration.env > ../.env
echo "MAGENTO_BASE_URL=http://localhost:8080" >> ../.env

set -a; . ../.env; set +a
curl -g -H "Authorization: Bearer $MAGENTO_ACCESS_TOKEN" \
  "http://localhost:8080/rest/all/V1/orders?searchCriteria[pageSize]=1&fields=items[increment_id,status],total_count"
```

The store is at http://localhost:8080 and the Admin at http://localhost:8080/admin (user `admin`, password `TestStore123`).

`docker compose down` stops the store and keeps its data. `docker compose down -v` deletes the data too, so the next start installs it again.

To update a store you set up earlier, build again, then add the products with mistakes. Your data and credentials stay the same, and the Integration gets the permissions that newer tools need.

```sh
docker compose up -d --build
docker compose logs -f magento    # wait for "Ready"
docker compose exec -T magento php /opt/teststore/seed-catalog.php
docker compose exec -T magento php /var/www/magento/bin/magento indexer:reindex
```

If your network inspects TLS traffic, put its CA certificate in `docker/certs/` as a `.crt` file before building.

Everything here is for local testing. The passwords are public, and the web server is PHP's built-in one.
