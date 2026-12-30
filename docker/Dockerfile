# Local Magento Open Source test store, built from the public GitHub sources.
# No Adobe Marketplace keys are needed. For development and testing only.
FROM ubuntu:24.04

ARG MAGENTO_VERSION=2.4.8-p5
ARG INVENTORY_VERSION=1.2.8-p5

# Behind a TLS-inspecting proxy, put its CA certificate in docker/certs/*.crt.
COPY certs/ /usr/local/share/ca-certificates/

RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl git unzip mysql-client-core-8.0 composer \
      php8.3-cli php8.3-bcmath php8.3-curl php8.3-gd php8.3-intl php8.3-mbstring \
      php8.3-mysql php8.3-soap php8.3-xml php8.3-zip \
  && update-ca-certificates && rm -rf /var/lib/apt/lists/*

RUN printf 'memory_limit=2G\nopcache.enable_cli=1\nopcache.memory_consumption=256\nopcache.max_accelerated_files=60000\nrealpath_cache_size=10M\nrealpath_cache_ttl=600\n' \
      > /etc/php/8.3/cli/conf.d/99-magento.ini

WORKDIR /var/www/magento
RUN git clone -q --depth 1 -b "$MAGENTO_VERSION" https://github.com/magento/magento2 . \
  && git clone -q --depth 1 -b "$INVENTORY_VERSION" https://github.com/magento/inventory /tmp/inventory \
  && git clone -q --depth 1 -b "$MAGENTO_VERSION" https://github.com/magento/magento2-sample-data /tmp/sample \
  && mkdir -p app/code/Magento \
  && cp -r /tmp/inventory/Inventory* app/code/Magento/ \
  && cp -r /tmp/sample/app/. app/ && cp -r /tmp/sample/pub/. pub/ \
  && rm -rf .git /tmp/inventory /tmp/sample

RUN COMPOSER_ALLOW_SUPERUSER=1 composer install --no-dev --no-interaction --no-progress --prefer-dist

COPY entrypoint.sh create-integration.php seed-orders.php seed-catalog.php /opt/teststore/
EXPOSE 8080
CMD ["bash", "/opt/teststore/entrypoint.sh"]
