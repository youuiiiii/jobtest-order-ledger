import { prisma } from "./db/prisma";
import { reconcile } from "./modules/orders/order.service";

// npm run reconcile. Ends with code 1 if anything disagrees.
async function main() {
  const { orders, checks, differences } = await reconcile();

  console.log(`${orders} orders, ${checks.length} checks`);

  if (differences.length === 0) {
    console.log("No differences.");
  } else {
    console.table(differences);
    process.exitCode = 1;
  }
}

main().finally(() => prisma.$disconnect());
