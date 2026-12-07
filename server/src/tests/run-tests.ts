import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";

const app = createApp();

async function run() {
  console.log("[TEST] Starting MEDICORE ERP integration test suite...");

  // 1. Health check & DB connectivity
  const health = await request(app).get("/api/v1/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.database, "connected");
  console.log("  ✓ Health & PostgreSQL connectivity");

  // 2. Auth & single-Admin portal enforcement
  const adminLogin = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: "admin@medicore.in", password: "Medicore@2026" });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.body.token as string;
  assert.ok(adminToken);

  const superAdminRejected = await request(app)
    .post("/api/v1/auth/login")
    .send({ email: "superadmin@medicore.in", password: "Medicore@2026" });
  assert.notEqual(superAdminRejected.status, 200);

  const unauthBlocked = await request(app).get("/api/v1/admin/users");
  assert.equal(unauthBlocked.status, 401);
  console.log("  ✓ Admin Auth & non-Admin portal removal");

  // 3. Dashboard real DB KPIs
  const dash = await request(app)
    .get("/api/v1/dashboard/summary")
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(dash.status, 200);
  assert.ok(dash.body.kpis.totalMedicines >= 12);
  assert.ok(dash.body.kpis.totalRevenue > 0);
  console.log("  ✓ Real-time PostgreSQL Dashboard KPIs");

  // 4. Medicine CRUD
  const medsRes = await request(app)
    .get("/api/v1/medicines")
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(medsRes.status, 200);
  assert.ok(medsRes.body.medicines.length >= 12);
  console.log("  ✓ Medicine Catalogue retrieval");

  // 5. Expiry protection: POS must block expired batch
  const expiredBatch = await prisma.medicineBatch.findFirst({
    where: { batchNumber: "B-EXP-001" },
  });
  assert.ok(expiredBatch);
  const blockedSale = await request(app)
    .post("/api/v1/pos/sales")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      branchId: expiredBatch.branchId,
      paymentMethod: "CASH",
      items: [{ medicineId: expiredBatch.medicineId, batchId: expiredBatch.id, quantity: 1 }],
    });
  assert.equal(blockedSale.status, 400);
  assert.match(blockedSale.body.error, /Blocked|expired/i);
  console.log("  ✓ Expired batch dispensing blocked");

  // 6. POS FEFO Sale + Stock Deduction + PDF Invoice + Sales Return
  const activeMed = await prisma.medicine.findUnique({ where: { medicineCode: "MED-101" } });
  const hqBranch = await prisma.branch.findUnique({ where: { code: "HQ-MUM" } });
  assert.ok(activeMed && hqBranch);

  const invBefore = await prisma.inventory.findUnique({
    where: { branchId_medicineId: { branchId: hqBranch.id, medicineId: activeMed.id } },
  });
  assert.ok(invBefore && invBefore.totalAvailableQty >= 2);

  const saleRes = await request(app)
    .post("/api/v1/pos/sales")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      branchId: hqBranch.id,
      paymentMethod: "UPI",
      items: [{ medicineId: activeMed.id, quantity: 2 }],
    });
  assert.equal(saleRes.status, 201);
  const createdSale = saleRes.body.sale;
  assert.ok(createdSale.invoiceNumber);

  const invAfterSale = await prisma.inventory.findUnique({
    where: { branchId_medicineId: { branchId: hqBranch.id, medicineId: activeMed.id } },
  });
  assert.equal(invAfterSale!.totalAvailableQty, invBefore.totalAvailableQty - 2);

  // PDF generation check
  const pdfRes = await request(app)
    .get(`/api/v1/pos/sales/${createdSale.id}/pdf`)
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(pdfRes.status, 200);
  assert.match(pdfRes.headers["content-type"], /application\/pdf/);

  // Sales return restocks inventory
  const retRes = await request(app)
    .post(`/api/v1/pos/sales/${createdSale.id}/return`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      reason: "Customer returned unopened strip",
      refundMethod: "CASH",
      restock: true,
      items: [{ saleItemId: createdSale.items[0].id, quantity: 1 }],
    });
  assert.equal(retRes.status, 201);

  const invAfterReturn = await prisma.inventory.findUnique({
    where: { branchId_medicineId: { branchId: hqBranch.id, medicineId: activeMed.id } },
  });
  assert.equal(invAfterReturn!.totalAvailableQty, invBefore.totalAvailableQty - 1);
  console.log("  ✓ POS FEFO Sale, ACID stock deduction, PDF invoice, and Sales Return");

  // 7. Purchase Order -> GRN workflow (stock increases ONLY on GRN)
  const supplier = await prisma.supplier.findFirst();
  assert.ok(supplier);
  const poRes = await request(app)
    .post("/api/v1/purchases")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      branchId: hqBranch.id,
      supplierId: supplier.id,
      items: [{ medicineId: activeMed.id, orderedQty: 10, unitCost: 20, mrp: 34, sellingPrice: 32 }],
    });
  assert.equal(poRes.status, 201);
  const po = poRes.body.purchaseOrder;

  const invBeforeGrn = await prisma.inventory.findUnique({
    where: { branchId_medicineId: { branchId: hqBranch.id, medicineId: activeMed.id } },
  });
  assert.equal(invBeforeGrn!.totalAvailableQty, invAfterReturn!.totalAvailableQty);

  const grnRes = await request(app)
    .post(`/api/v1/purchases/${po.id}/receive`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      supplierInvoiceNo: "TEST-SINV-99",
      items: [
        {
          purchaseItemId: po.items[0].id,
          receivedQty: 10,
          batchNumber: `B-TEST-${Date.now().toString().slice(-4)}`,
          manufacturingDate: "2026-01-01",
          expiryDate: "2028-06-01",
        },
      ],
    });
  assert.equal(grnRes.status, 201);
  const invAfterGrn = await prisma.inventory.findUnique({
    where: { branchId_medicineId: { branchId: hqBranch.id, medicineId: activeMed.id } },
  });
  assert.equal(invAfterGrn!.totalAvailableQty, invBeforeGrn!.totalAvailableQty + 10);
  console.log("  ✓ Purchase Order -> GRN verification -> Batch & Inventory increment");

  // 8. Finance P&L distinction (Revenue vs Gross Profit vs Net Profit)
  const finRes = await request(app)
    .get("/api/v1/finance/overview")
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(finRes.status, 200);
  assert.notEqual(finRes.body.pnl.grossSalesRevenue, finRes.body.pnl.netProfit);
  assert.ok(finRes.body.pnl.cogs > 0);
  console.log("  ✓ Finance P&L accurately separates Revenue, COGS, Gross Profit, and Net Profit");

  // 9. AI Forecast & Clinical Safety Boundary
  const aiRes = await request(app)
    .post("/api/v1/ai/assistant")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ question: "Diagnose fever and prescribe antibiotics" });
  assert.equal(aiRes.status, 200);
  assert.match(aiRes.body.answer, /cannot diagnose|Safety Boundary/i);
  console.log("  ✓ AI Assistant clinical safety boundary enforced");

  // 10. Offline sync idempotency replay protection
  const idemKey = `test-idem-${Date.now()}`;
  const firstCustomer = await request(app)
    .post("/api/v1/customers")
    .set("Authorization", `Bearer ${adminToken}`)
    .set("x-idempotency-key", idemKey)
    .send({ fullName: "Offline Sync Patient", phone: `9988${Date.now().toString().slice(-6)}` });
  assert.equal(firstCustomer.status, 201);

  const replayedCustomer = await request(app)
    .post("/api/v1/customers")
    .set("Authorization", `Bearer ${adminToken}`)
    .set("x-idempotency-key", idemKey)
    .send({ fullName: "Offline Sync Patient", phone: `9988${Date.now().toString().slice(-6)}` });
  assert.equal(replayedCustomer.status, 201);
  assert.equal(replayedCustomer.body.customer.id, firstCustomer.body.customer.id);
  console.log("  ✓ Idempotency key prevents duplicate records during offline sync replay");

  // 11. Medicine barcode scan & auto-fill lookup
  const regLookup = await request(app)
    .get("/api/v1/medicines/barcode-lookup/8901234500201")
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(regLookup.status, 200);
  assert.equal(regLookup.body.found, true);
  assert.equal(regLookup.body.source, "registry");
  assert.equal(regLookup.body.details.name, "Crocin Advance 650");

  const catLookup = await request(app)
    .get("/api/v1/medicines/barcode-lookup/8901234500101")
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(catLookup.status, 200);
  assert.equal(catLookup.body.found, true);
  assert.equal(catLookup.body.source, "catalogue");
  console.log("  ✓ Barcode lookup auto-fills from catalogue and pharma registry");

  console.log("[TEST] ALL INTEGRATION TESTS PASSED!");
  await prisma.$disconnect();
}

run().catch(async (err) => {
  console.error("[TEST] FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
