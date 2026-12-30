#!/usr/bin/env bash
# Installs Magento on first start, then serves it with PHP's built-in server.
set -euo pipefail
cd /var/www/magento
BASE_URL="${BASE_URL:-http://localhost:8080/}"

if [ ! -f /state/env.php ]; then
  echo "== Installing Magento (first start only)"
  php bin/magento setup:install --no-interaction \
    --base-url="$BASE_URL" --db-host=db --db-name=magento --db-user=magento --db-password=magento \
    --search-engine=opensearch --opensearch-host=search --opensearch-port=9200 --opensearch-index-prefix=teststore \
    --admin-firstname=Test --admin-lastname=Admin --admin-email=admin@example.com \
    --admin-user=admin --admin-password="${ADMIN_PASSWORD:-TestStore123}" \
    --backend-frontname=admin --use-rewrites=1 --currency=USD --timezone=UTC --language=en_US
  php bin/magento config:set -q oauth/consumer/enable_integration_as_bearer 1
  php bin/magento indexer:reindex
  echo "== Creating sample orders"
  php -d memory_limit=2G /opt/teststore/seed-orders.php
  php /opt/teststore/seed-catalog.php
  php bin/magento indexer:reindex -q || true
  mkdir -p /state && cp app/etc/env.php /state/env.php && cp app/etc/config.php /state/config.php
else
  # The container was recreated but the database was kept.
  cp /state/env.php app/etc/env.php && cp /state/config.php app/etc/config.php
fi

echo "== Read-only Integration (saved to /state/integration.env)"
php /opt/teststore/create-integration.php | tee /state/integration.env
php bin/magento cache:flush -q || true
echo "== Ready: $BASE_URL"
exec env PHP_CLI_SERVER_WORKERS=4 php -S 0.0.0.0:8080 -t ./pub/ ./phpserver/router.php
