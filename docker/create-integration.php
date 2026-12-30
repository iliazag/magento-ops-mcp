<?php
/** Creates or updates an active Integration limited to the resources the read tools need, and prints its credentials. */
use Magento\Framework\App\Bootstrap;

require '/var/www/magento/app/bootstrap.php';
$om = Bootstrap::create(BP, $_SERVER)->getObjectManager();
$om->get(\Magento\Framework\App\State::class)->setAreaCode('adminhtml');

const NAME = 'MCP read-only';
const RESOURCES = [
    'Magento_Sales::sales', 'Magento_Sales::sales_operation', 'Magento_Sales::sales_order',
    'Magento_Sales::actions', 'Magento_Sales::actions_view',      // orders
    'Magento_Sales::shipment',                                   // shipments and tracking
    'Magento_Sales::sales_creditmemo',                           // refunds
    'Magento_Customer::customer',                                // customers
    'Magento_Backend::stores', 'Magento_Backend::stores_settings', 'Magento_Backend::store', // websites and store views
    'Magento_Catalog::catalog', 'Magento_Catalog::catalog_inventory', 'Magento_Catalog::products', // products, legacy stock
    'Magento_InventoryApi::inventory', 'Magento_InventoryApi::source', // sources
    'Magento_InventorySalesApi::stock',                          // salable quantity
];

$service = $om->get(\Magento\Integration\Api\IntegrationServiceInterface::class);
$oauth = $om->get(\Magento\Integration\Api\OauthServiceInterface::class);
$integration = $service->findByName(NAME);
if (!$integration->getId()) {
    $integration = $service->create(['name' => NAME, 'status' => 1, 'all_resources' => 0, 'resource' => RESOURCES]);
    $oauth->createAccessToken($integration->getConsumerId(), true);
} else {
    // Applies changes to the list above without issuing new credentials.
    $service->update(['integration_id' => $integration->getId(), 'name' => NAME, 'status' => 1, 'all_resources' => 0, 'resource' => RESOURCES]);
}
$consumer = $oauth->loadConsumer($integration->getConsumerId());
$token = $oauth->getAccessToken($integration->getConsumerId());

echo "MAGENTO_CONSUMER_KEY={$consumer->getKey()}\n";
echo "MAGENTO_CONSUMER_SECRET={$consumer->getSecret()}\n";
echo "MAGENTO_ACCESS_TOKEN={$token->getToken()}\n";
echo "MAGENTO_ACCESS_TOKEN_SECRET={$token->getSecret()}\n";
