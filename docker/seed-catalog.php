<?php
/** Adds three products with typical catalog mistakes, so that catalog_health has something to find. Safe to run again. */
use Magento\Framework\App\Bootstrap;

require '/var/www/magento/app/bootstrap.php';
$om = Bootstrap::create(BP, $_SERVER)->getObjectManager();
$om->get(\Magento\Framework\App\State::class)->setAreaCode('adminhtml');
$products = $om->get(\Magento\Catalog\Api\ProductRepositoryInterface::class);
$sources = $om->get(\Magento\InventoryApi\Api\SourceItemsSaveInterface::class);

$mistakes = [
    // sku, name, price, quantity
    ['TEST-NO-IMAGE', 'Trail Running Belt', 19.0, 40],
    ['TEST-ZERO-PRICE', 'Recovery Massage Ball', 0.0, 25],
    ['TEST-EVERYTHING', 'Travel Yoga Towel', 0.0, 0],
];
foreach ($mistakes as [$sku, $name, $price, $qty]) {
    try {
        $products->get($sku);
        continue;
    } catch (\Magento\Framework\Exception\NoSuchEntityException) {
        // Not there yet.
    }
    $product = $om->create(\Magento\Catalog\Model\Product::class);
    $product->setTypeId('simple')->setAttributeSetId(4)->setWebsiteIds([1])->setSku($sku)->setName($name)
        ->setPrice($price)->setWeight(1)->setStatus(1)->setVisibility(4)
        ->setStockData(['manage_stock' => 1, 'qty' => $qty, 'is_in_stock' => $qty > 0 ? 1 : 0]);
    $products->save($product);
    $item = $om->create(\Magento\InventoryApi\Api\Data\SourceItemInterface::class);
    $item->setSku($sku); $item->setSourceCode('default'); $item->setQuantity($qty); $item->setStatus($qty > 0 ? 1 : 0);
    $sources->execute([$item]);
    echo "$sku added\n";
}
