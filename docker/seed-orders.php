<?php
/** Adds varied, back-dated orders and some low stock on top of Magento's sample data. All people are fictional. */
use Magento\Framework\App\Bootstrap;
use Magento\Sales\Model\Order;

require '/var/www/magento/app/bootstrap.php';
$om = Bootstrap::create(BP, $_SERVER)->getObjectManager();
$om->get(\Magento\Framework\App\State::class)->setAreaCode('adminhtml');
mt_srand(42);

$db = $om->get(\Magento\Framework\App\ResourceConnection::class);
$conn = $db->getConnection();
$products = $om->get(\Magento\Catalog\Api\ProductRepositoryInterface::class);
$quotes = $om->get(\Magento\Quote\Api\CartRepositoryInterface::class);
$management = $om->get(\Magento\Quote\Api\CartManagementInterface::class);
$orders = $om->get(\Magento\Sales\Api\OrderRepositoryInterface::class);
$store = $om->get(\Magento\Store\Model\StoreManagerInterface::class)->getStore(1);
$om->get(\Magento\Store\Model\StoreManagerInterface::class)->setCurrentStore(1);

$skus = $conn->fetchCol("SELECT sku FROM catalog_product_entity WHERE type_id='simple' AND has_options=0 ORDER BY entity_id LIMIT 60");
$people = [['Ada', 'Moreno'], ['Ben', 'Okafor'], ['Chloe', 'Lindqvist'], ['Dev', 'Patel'], ['Elena', 'Rossi'], ['Finn', 'Gallagher'], ['Grace', 'Kim'], ['Hugo', 'Martin']];
// [target state, age in days]
$plan = [];
foreach ([1, 2, 3, 9, 15, 24] as $d) { $plan[] = ['pending', $d]; }
foreach ([0, 1, 2, 4, 6, 8, 12, 19, 33] as $d) { $plan[] = ['processing', $d]; }
foreach ([3, 5, 7, 10, 14, 18, 22, 27, 35, 41, 50, 58] as $d) { $plan[] = ['complete', $d]; }
foreach ([4, 16, 30] as $d) { $plan[] = ['canceled', $d]; }
foreach ([5, 11] as $d) { $plan[] = ['holded', $d]; }
foreach ([13, 28, 44] as $d) { $plan[] = ['closed', $d]; }

foreach ($plan as $i => [$state, $days]) {
    [$first, $last] = $people[$i % count($people)];
    $email = strtolower("$first.$last@example.com");
    $address = ['firstname' => $first, 'lastname' => $last, 'street' => (100 + $i) . ' Example Street', 'city' => 'Austin',
        'country_id' => 'US', 'region_id' => 57, 'postcode' => '78701', 'telephone' => '512-555-01' . sprintf('%02d', $i)];
    $quote = $quotes->get($management->createEmptyCart());
    $quote->setStore($store)->setCurrency()->setCheckoutMethod('guest')->setCustomerIsGuest(true)
        ->setCustomerEmail($email)->setCustomerFirstname($first)->setCustomerLastname($last)->setCustomerGroupId(0);
    foreach ((array) array_rand($skus, mt_rand(1, 3)) as $k) {
        $quote->addProduct($products->get($skus[$k], false, 1, true), mt_rand(1, 3));
    }
    $quote->getBillingAddress()->addData($address);
    $quote->getShippingAddress()->addData($address)->setCollectShippingRates(true)->collectShippingRates()->setShippingMethod('flatrate_flatrate');
    $quote->getPayment()->importData(['method' => 'checkmo']);
    $quote->setInventoryProcessed(false)->collectTotals();
    $quotes->save($quote);
    $order = $orders->get($management->placeOrder($quote->getId()));

    $tx = $om->create(\Magento\Framework\DB\Transaction::class);
    if (in_array($state, ['processing', 'complete', 'closed'], true)) {
        $invoice = $om->get(\Magento\Sales\Model\Service\InvoiceService::class)->prepareInvoice($order);
        $invoice->register();
        $order->setIsInProcess(true);
        $tx->addObject($invoice)->addObject($order)->save();
    }
    if (in_array($state, ['complete', 'closed'], true)) {
        $om->create(\Magento\Sales\Api\ShipOrderInterface::class)->execute($order->getId());
    }
    if ($state === 'closed') {
        $om->create(\Magento\Sales\Api\RefundOrderInterface::class)->execute($order->getId());
    }
    if ($state === 'canceled') { $order->cancel(); $orders->save($order); }
    if ($state === 'holded') { $order->hold(); $orders->save($order); }
    if ($state === 'processing' && $days > 7) {
        $fresh = $om->create(Order::class)->load($order->getId());
        $fresh->addCommentToStatusHistory('Waiting for the warehouse to confirm stock.')->save();
    }
    $at = gmdate('Y-m-d H:i:s', time() - $days * 86400 - mt_rand(0, 36000));
    foreach (['sales_order', 'sales_order_grid', 'sales_invoice', 'sales_shipment', 'sales_creditmemo'] as $t) {
        $col = in_array($t, ['sales_order', 'sales_order_grid'], true) ? 'entity_id' : 'order_id';
        $conn->update($db->getTableName($t), ['created_at' => $at, 'updated_at' => $at], ["$col = ?" => $order->getId()]);
    }
    echo "#{$order->getIncrementId()} $state, $days days old\n";
}

// Low stock on ten products. Refunded ones are skipped, because their reservations make the numbers confusing.
$refunded = $conn->fetchCol("SELECT DISTINCT i.sku FROM sales_order_item i JOIN sales_order o ON o.entity_id = i.order_id WHERE o.state = 'closed'");
foreach (array_slice(array_values(array_diff($skus, $refunded)), 0, 10) as $n => $sku) {
    $qty = [0, 1, 2, 2, 3, 3, 4, 5, 5, 6][$n];
    $item = $om->create(\Magento\InventoryApi\Api\Data\SourceItemInterface::class);
    $item->setSku($sku); $item->setSourceCode('default'); $item->setQuantity($qty); $item->setStatus($qty > 0 ? 1 : 0);
    $om->get(\Magento\InventoryApi\Api\SourceItemsSaveInterface::class)->execute([$item]);
}
