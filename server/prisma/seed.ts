import { PrismaClient, RoleCode } from "@prisma/client";
import { PERMISSIONS, ROLE_META, ROLE_PERMISSION_MAP } from "../src/config/rbac.js";
import { hashPassword } from "../src/lib/security.js";
import { computeGstSplit, roundMoney } from "../src/lib/decimal.js";

const prisma = new PrismaClient();

async function main() {
  console.log("[SEED] Seeding MEDICORE ERP PostgreSQL database...");

  // 1. Permissions & Roles
  const permRecords = new Map<string, string>();
  for (const p of PERMISSIONS) {
    const rec = await prisma.permission.upsert({
      where: { code: p.code },
      update: { module: p.module, description: p.description },
      create: p,
    });
    permRecords.set(p.code, rec.id);
  }

  const roleRecords = new Map<RoleCode, string>();
  for (const code of Object.keys(ROLE_META) as RoleCode[]) {
    const meta = ROLE_META[code];
    if (!meta) continue;
    const role = await prisma.role.upsert({
      where: { code },
      update: { name: meta.name, description: meta.description },
      create: { code, name: meta.name, description: meta.description, isSystem: true },
    });
    roleRecords.set(code, role.id);

    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    const permIds = (ROLE_PERMISSION_MAP[code] || [])
      .map((c) => permRecords.get(c))
      .filter((id): id is string => Boolean(id));
    if (permIds.length > 0) {
      await prisma.rolePermission.createMany({
        data: permIds.map((permissionId) => ({ roleId: role.id, permissionId })),
      });
    }
  }

  // 2. Branches
  const branchesData = [
    {
      code: "HQ-MUM",
      name: "Medicore Flagship — Bandra West",
      address: "14 Hill Road, Bandra West",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400050",
      phone: "+91-22-26401122",
      email: "bandra@medicore.in",
      gstin: "27AABCM1234F1Z5",
      drugLicenseNo: "MH-MZ4-412098",
      isHeadquarters: true,
    },
    {
      code: "BR-PUN",
      name: "Medicore Dispensary — Koregaon Park",
      address: "88 Lane 7, Koregaon Park",
      city: "Pune",
      state: "Maharashtra",
      pincode: "411001",
      phone: "+91-20-26158899",
      email: "pune@medicore.in",
      gstin: "27AABCM1234F2Z4",
      drugLicenseNo: "MH-PZ2-319402",
      isHeadquarters: false,
    },
    {
      code: "BR-BLR",
      name: "Medicore Wellness — Indiranagar",
      address: "100 Feet Road, HAL 2nd Stage",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560038",
      phone: "+91-80-41129900",
      email: "bengaluru@medicore.in",
      gstin: "29AABCM1234F1Z1",
      drugLicenseNo: "KA-BNG-783120",
      isHeadquarters: false,
    },
  ];

  const branches = [];
  for (const b of branchesData) {
    const branch = await prisma.branch.upsert({
      where: { code: b.code },
      update: b,
      create: b,
    });
    branches.push(branch);
  }
  const hq = branches[0];
  const pune = branches[1];
  const blr = branches[2];

  // 3. Single Admin Account (password: Medicore@2026) — remove all other role portals
  const defaultHash = await hashPassword("Medicore@2026");
  const adminUser = await prisma.user.upsert({
    where: { email: "admin@medicore.in" },
    update: {
      fullName: "Medicore Admin",
      branchId: hq.id,
      passwordHash: defaultHash,
      status: "ACTIVE",
      deletedAt: null,
    },
    create: {
      email: "admin@medicore.in",
      passwordHash: defaultHash,
      fullName: "Medicore Admin",
      phone: "+91-9820010002",
      branchId: hq.id,
      status: "ACTIVE",
    },
  });
  const adminId = adminUser.id;
  const adminRoleId = roleRecords.get("PHARMACY_ADMIN")!;

  await prisma.userRole.deleteMany({ where: { userId: adminId } });
  await prisma.userRole.create({
    data: { userId: adminId, roleId: adminRoleId, branchId: hq.id },
  });

  // Deactivate & unlink any non-Admin accounts/sessions from earlier multi-role seeds
  const removedEmails = [
    "superadmin@medicore.in",
    "manager@medicore.in",
    "pharmacist@medicore.in",
    "cashier@medicore.in",
    "inventory@medicore.in",
    "accountant@medicore.in",
    "supplier@medicore.in",
    "customer@medicore.in",
    "pune.manager@medicore.in",
  ];
  const nonAdminUsers = await prisma.user.findMany({
    where: { email: { in: removedEmails } },
    select: { id: true },
  });
  if (nonAdminUsers.length > 0) {
    const ids = nonAdminUsers.map((u) => u.id);
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userSession.updateMany({
      where: { userId: { in: ids }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await prisma.user.updateMany({
      where: { id: { in: ids } },
      data: { status: "INACTIVE", deletedAt: new Date() },
    });
  }

  await prisma.branch.update({ where: { id: hq.id }, data: { managerId: adminId } });
  await prisma.branch.update({ where: { id: pune.id }, data: { managerId: adminId } });

  // 4. Employees
  const existingEmps = await prisma.employee.count();
  if (existingEmps === 0) {
    const empSeeds = [
      { code: "EMP-1001", userId: adminId, branchId: hq.id, fullName: "Medicore Admin", email: "admin@medicore.in", phone: "+91-9820010002", designation: "Pharmacy Administrator", department: "Operations", salary: 72000 },
      { code: "EMP-1002", userId: null, branchId: hq.id, fullName: "Priya Iyer", email: "priya.iyer@medicore.in", phone: "+91-9820010004", designation: "Chief Pharmacist", department: "Dispensary", salary: 58000 },
      { code: "EMP-1003", userId: null, branchId: hq.id, fullName: "Vikram Joshi", email: "vikram.joshi@medicore.in", phone: "+91-9820010005", designation: "POS Executive", department: "Front Desk", salary: 32000 },
      { code: "EMP-1004", userId: null, branchId: hq.id, fullName: "Sneha Patil", email: "sneha.patil@medicore.in", phone: "+91-9820010006", designation: "Inventory Lead", department: "Warehouse", salary: 46000 },
      { code: "EMP-1005", userId: null, branchId: pune.id, fullName: "Karan Malhotra", email: "karan.malhotra@medicore.in", phone: "+91-9820010010", designation: "Branch Lead", department: "Operations", salary: 65000 },
    ];
    for (const e of empSeeds) {
      await prisma.employee.create({
        data: {
          employeeCode: e.code,
          userId: e.userId,
          branchId: e.branchId,
          fullName: e.fullName,
          email: e.email,
          phone: e.phone,
          designation: e.designation,
          department: e.department,
          dateOfJoining: new Date("2025-04-01"),
          baseSalary: e.salary,
        },
      });
    }
  }

  // 5. Categories
  const categoryNames = [
    { name: "Tablets", gst: 12 },
    { name: "Capsules", gst: 12 },
    { name: "Syrups", gst: 12 },
    { name: "Injections", gst: 12 },
    { name: "Ointments", gst: 12 },
    { name: "Drops", gst: 12 },
    { name: "Medical devices", gst: 12 },
    { name: "Surgical supplies", gst: 5 },
    { name: "Personal care", gst: 18 },
  ];
  const catMap = new Map<string, string>();
  for (const c of categoryNames) {
    const slug = c.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const rec = await prisma.category.upsert({
      where: { slug },
      update: { gstDefaultRate: c.gst },
      create: { name: c.name, slug, gstDefaultRate: c.gst },
    });
    catMap.set(c.name, rec.id);
  }

  // 6. Manufacturers
  const mfgList = [
    { name: "Cipla Ltd", code: "CIPLA" },
    { name: "Sun Pharmaceutical", code: "SUN" },
    { name: "Dr. Reddy's Laboratories", code: "DRL" },
    { name: "Abbott Healthcare", code: "ABT" },
    { name: "Mankind Pharma", code: "MNK" },
    { name: "GSK Pharmaceuticals", code: "GSK" },
  ];
  const mfgMap = new Map<string, string>();
  for (const m of mfgList) {
    const rec = await prisma.manufacturer.upsert({
      where: { code: m.code },
      update: { name: m.name },
      create: m,
    });
    mfgMap.set(m.code, rec.id);
  }

  // 7. Suppliers
  const supSeeds = [
    {
      code: "SUP-2001",
      companyName: "MedLine Wholesale Distributors",
      contactPerson: "Rajesh Shah",
      phone: "+91-22-40912200",
      email: "orders@medlinewholesale.in",
      address: "Plot 42, MIDC Andheri East",
      city: "Mumbai",
      state: "Maharashtra",
      gstin: "27AAACM9876D1Z2",
      dl: "MH-WH-901234",
      terms: 30,
      balance: 48500,
      userId: null,
    },
    {
      code: "SUP-2002",
      companyName: "Apollo Pharma Logistics",
      contactPerson: "Neha Verma",
      phone: "+91-20-66718800",
      email: "supply@apollologistics.in",
      address: "Bhosari Industrial Estate",
      city: "Pune",
      state: "Maharashtra",
      gstin: "27AABCA4512H1Z8",
      dl: "MH-WH-552100",
      terms: 45,
      balance: 22400,
      userId: null,
    },
    {
      code: "SUP-2003",
      companyName: "Deccan Surgicals & Devices",
      contactPerson: "Arjun Reddy",
      phone: "+91-80-22114455",
      email: "billing@deccansurgicals.in",
      address: "Peenya 2nd Phase",
      city: "Bengaluru",
      state: "Karnataka",
      gstin: "29AABCD7788K1Z4",
      dl: "KA-WH-118822",
      terms: 30,
      balance: 0,
      userId: null,
    },
  ];

  const supMap = new Map<string, string>();
  for (const s of supSeeds) {
    const rec = await prisma.supplier.upsert({
      where: { supplierCode: s.code },
      update: {},
      create: {
        supplierCode: s.code,
        companyName: s.companyName,
        contactPerson: s.contactPerson,
        phone: s.phone,
        email: s.email,
        address: s.address,
        city: s.city,
        state: s.state,
        gstin: s.gstin,
        drugLicenseNo: s.dl,
        paymentTermsDays: s.terms,
        openingBalance: s.balance,
        currentBalance: s.balance,
        userId: s.userId,
      },
    });
    supMap.set(s.code, rec.id);
  }

  // 8. Medicines Catalogue
  const medSeeds = [
    { code: "MED-101", name: "Dolo 650", generic: "Paracetamol", brand: "Dolo", cat: "Tablets", mfg: "MNK", comp: "Paracetamol IP 650mg", form: "Tablet", str: "650mg", pack: "15 Tabs", hsn: "30049099", gst: 12, bc: "8901234500101", rx: "OTC", rack: "Rack A-01", reorder: 80, cost: 21, mrp: 34, sell: 32 },
    { code: "MED-102", name: "Augmentin 625 Duo", generic: "Amoxycillin + Clavulanic Acid", brand: "Augmentin", cat: "Tablets", mfg: "GSK", comp: "Amoxycillin 500mg + Clavulanate 125mg", form: "Tablet", str: "625mg", pack: "10 Tabs", hsn: "30041020", gst: 12, bc: "8901234500102", rx: "SCHEDULE_H1", rack: "Rack A-02", reorder: 60, cost: 145, mrp: 218, sell: 205 },
    { code: "MED-103", name: "Pan-D Capsule", generic: "Pantoprazole + Domperidone", brand: "Pan-D", cat: "Capsules", mfg: "ABT", comp: "Pantoprazole 40mg + Domperidone 30mg SR", form: "Capsule", str: "40mg/30mg", pack: "15 Caps", hsn: "30049099", gst: 12, bc: "8901234500103", rx: "SCHEDULE_H", rack: "Rack B-01", reorder: 70, cost: 128, mrp: 199, sell: 185 },
    { code: "MED-104", name: "Azithral 500", generic: "Azithromycin", brand: "Azithral", cat: "Tablets", mfg: "CIPLA", comp: "Azithromycin IP 500mg", form: "Tablet", str: "500mg", pack: "5 Tabs", hsn: "30042019", gst: 12, bc: "8901234500104", rx: "SCHEDULE_H", rack: "Rack A-02", reorder: 50, cost: 82, mrp: 132, sell: 122 },
    { code: "MED-105", name: "Ascoril LS Syrup", generic: "Levosalbutamol + Ambroxol + Guaiphenesin", brand: "Ascoril", cat: "Syrups", mfg: "DRL", comp: "Levosalbutamol 1mg + Ambroxol 30mg/5ml", form: "Syrup", str: "100ml", pack: "100ml Bottle", hsn: "30049099", gst: 12, bc: "8901234500105", rx: "SCHEDULE_H", rack: "Rack C-01", reorder: 40, cost: 78, mrp: 124, sell: 118 },
    { code: "MED-106", name: "Lantus SoloStar Pen", generic: "Insulin Glargine", brand: "Lantus", cat: "Injections", mfg: "SUN", comp: "Insulin Glargine 100 IU/ml", form: "Injection", str: "100 IU/ml", pack: "3ml Prefilled Pen", hsn: "30043110", gst: 5, bc: "8901234500106", rx: "SCHEDULE_H", rack: "Cold Fridge F-01", reorder: 20, cost: 495, mrp: 685, sell: 650 },
    { code: "MED-107", name: "Betadine Ointment", generic: "Povidone-Iodine", brand: "Betadine", cat: "Ointments", mfg: "MNK", comp: "Povidone-Iodine 5% w/w", form: "Ointment", str: "5%", pack: "20g Tube", hsn: "30049099", gst: 12, bc: "8901234500107", rx: "OTC", rack: "Rack D-01", reorder: 40, cost: 68, mrp: 112, sell: 105 },
    { code: "MED-108", name: "Refresh Tears Eye Drops", generic: "Carboxymethylcellulose", brand: "Refresh", cat: "Drops", mfg: "ABT", comp: "Carboxymethylcellulose Sodium 0.5%", form: "Eye Drops", str: "0.5%", pack: "10ml Vial", hsn: "30049099", gst: 12, bc: "8901234500108", rx: "OTC", rack: "Rack D-02", reorder: 35, cost: 92, mrp: 148, sell: 139 },
    { code: "MED-109", name: "Accu-Chek Active Strips", generic: "Blood Glucose Test Strips", brand: "Accu-Chek", cat: "Medical devices", mfg: "ABT", comp: "Diagnostic Glucose Strips", form: "Device Consumable", str: "50 Strips", pack: "50 Strips Box", hsn: "38220090", gst: 12, bc: "8901234500109", rx: "OTC", rack: "Rack E-01", reorder: 25, cost: 690, mrp: 975, sell: 920 },
    { code: "MED-110", name: "3M Micropore Surgical Tape", generic: "Hypoallergenic Paper Tape", brand: "Micropore", cat: "Surgical supplies", mfg: "CIPLA", comp: "Non-woven Rayon Backing 1 inch", form: "Surgical", str: "1 inch", pack: "1 Roll", hsn: "30059090", gst: 5, bc: "8901234500110", rx: "OTC", rack: "Rack E-02", reorder: 60, cost: 48, mrp: 85, sell: 78 },
    { code: "MED-111", name: "Cetaphil Gentle Cleanser", generic: "Skin Cleanser", brand: "Cetaphil", cat: "Personal care", mfg: "GSK", comp: "Niacinamide + Panthenol Gentle Formula", form: "Lotion", str: "250ml", pack: "250ml Bottle", hsn: "33049990", gst: 18, bc: "8901234500111", rx: "OTC", rack: "Rack F-01", reorder: 25, cost: 410, mrp: 635, sell: 595 },
    { code: "MED-112", name: "Telma 40", generic: "Telmisartan", brand: "Telma", cat: "Tablets", mfg: "SUN", comp: "Telmisartan IP 40mg", form: "Tablet", str: "40mg", pack: "15 Tabs", hsn: "30049099", gst: 12, bc: "8901234500112", rx: "SCHEDULE_H", rack: "Rack B-02", reorder: 90, cost: 138, mrp: 226, sell: 210 },
  ];

  const medRecords: Array<{ id: string; code: string; rack: string; cost: number; mrp: number; sell: number; gst: number }> = [];
  for (const m of medSeeds) {
    const rec = await prisma.medicine.upsert({
      where: { medicineCode: m.code },
      update: { rackLocation: m.rack },
      create: {
        medicineCode: m.code,
        name: m.name,
        genericName: m.generic,
        brandName: m.brand,
        categoryId: catMap.get(m.cat)!,
        manufacturerId: mfgMap.get(m.mfg)!,
        composition: m.comp,
        dosageForm: m.form,
        strength: m.str,
        packSize: m.pack,
        hsnCode: m.hsn,
        gstRate: m.gst,
        barcode: m.bc,
        rackLocation: m.rack,
        prescriptionType: m.rx as "OTC" | "SCHEDULE_H" | "SCHEDULE_H1",
        storageCondition: m.cat === "Injections" ? "Cold chain 2°C – 8°C" : "Store below 25°C in a dry place",
        minReorderLevel: m.reorder,
      },
    });
    medRecords.push({ id: rec.id, code: m.code, rack: m.rack, cost: m.cost, mrp: m.mrp, sell: m.sell, gst: m.gst });
  }

  // 9. Batches & Inventory across branches (including near-expiry and expired batch for realistic alerts)
  const existingBatches = await prisma.medicineBatch.count();
  const now = new Date();
  const sup1 = supMap.get("SUP-2001")!;
  const sup2 = supMap.get("SUP-2002")!;

  if (existingBatches === 0) {
    for (let idx = 0; idx < medRecords.length; idx++) {
      const m = medRecords[idx];
      for (const bIdx of [0, 1, 2]) {
        const branch = branches[bIdx];
        const qty = bIdx === 0 ? 180 - idx * 8 : bIdx === 1 ? 95 - idx * 4 : 70;
        const finalQty = Math.max(18, qty);
        const batchNumber = `B${branch.code.slice(-3)}-${2400 + idx}`;
        const batch = await prisma.medicineBatch.create({
          data: {
            batchNumber,
            medicineId: m.id,
            branchId: branch.id,
            supplierId: idx % 2 === 0 ? sup1 : sup2,
            manufacturingDate: new Date(now.getTime() - 150 * 86400000),
            expiryDate: new Date(now.getTime() + (365 + idx * 30) * 86400000),
            purchasePrice: m.cost,
            mrp: m.mrp,
            sellingPrice: m.sell,
            gstRate: m.gst,
            initialQty: finalQty + 30,
            availableQty: finalQty,
            storageLocation: m.rack,
            status: "ACTIVE",
          },
        });

        await prisma.inventory.upsert({
          where: { branchId_medicineId: { branchId: branch.id, medicineId: m.id } },
          update: { totalAvailableQty: finalQty },
          create: {
            branchId: branch.id,
            medicineId: m.id,
            totalAvailableQty: finalQty,
            reorderLevel: 50,
          },
        });

        await prisma.stockMovement.create({
          data: {
            branchId: branch.id,
            medicineId: m.id,
            batchId: batch.id,
            movementType: "PURCHASE_IN",
            quantityDelta: finalQty + 30,
            balanceAfter: finalQty,
            unitCost: m.cost,
            referenceType: "OPENING_STOCK",
            referenceId: batch.batchNumber,
            reason: "Initial certified branch stock",
            performedById: adminId,
          },
        });
      }
    }

    // Add 1 near-expiry batch (18 days), 1 45-day batch, and 1 expired batch in HQ for Expiry module
    const nearExpMed = medRecords[1]; // Augmentin
    await prisma.medicineBatch.create({
      data: {
        batchNumber: "B-NEAR-18D",
        medicineId: nearExpMed.id,
        branchId: hq.id,
        supplierId: sup1,
        manufacturingDate: new Date(now.getTime() - 500 * 86400000),
        expiryDate: new Date(now.getTime() + 18 * 86400000),
        purchasePrice: nearExpMed.cost,
        mrp: nearExpMed.mrp,
        sellingPrice: nearExpMed.sell,
        gstRate: nearExpMed.gst,
        initialQty: 24,
        availableQty: 24,
        storageLocation: "FEFO-Priority-01",
        status: "ACTIVE",
      },
    });

    const expMed = medRecords[4]; // Ascoril
    await prisma.medicineBatch.create({
      data: {
        batchNumber: "B-EXP-001",
        medicineId: expMed.id,
        branchId: hq.id,
        supplierId: sup2,
        manufacturingDate: new Date(now.getTime() - 750 * 86400000),
        expiryDate: new Date(now.getTime() - 12 * 86400000),
        purchasePrice: expMed.cost,
        mrp: expMed.mrp,
        sellingPrice: expMed.sell,
        gstRate: expMed.gst,
        initialQty: 14,
        availableQty: 14,
        storageLocation: "Quarantine-Bin-Q1",
        status: "EXPIRED",
      },
    });

    // Make MED-109 low stock at HQ to trigger low-stock alert cleanly
    await prisma.medicineBatch.updateMany({
      where: { branchId: hq.id, medicineId: medRecords[8].id },
      data: { availableQty: 12 },
    });
    await prisma.inventory.update({
      where: { branchId_medicineId: { branchId: hq.id, medicineId: medRecords[8].id } },
      data: { totalAvailableQty: 12, reorderLevel: 30 },
    });
  } else {
    for (const m of medRecords) {
      await prisma.medicineBatch.updateMany({
        where: { medicineId: m.id, status: "ACTIVE" },
        data: { storageLocation: m.rack },
      });
    }
  }

  // 10. Customers & Prescriptions
  const custSeeds = [
    { code: "CUST-10001", name: "Ananya Sharma", phone: "9820112233", email: "ananya.sharma@example.com", address: "402 Sea Breeze, Bandra West, Mumbai", userId: null, points: 140 },
    { code: "CUST-10002", name: "Rajiv Menon", phone: "9820112244", email: "rajiv.menon@example.com", address: "12 Pali Hill, Bandra, Mumbai", userId: null, points: 85 },
    { code: "CUST-10003", name: "Farida Khan", phone: "9820112255", email: "farida.k@example.com", address: "74 Koregaon Park, Pune", userId: null, points: 210 },
    { code: "CUST-10004", name: "Suresh Bhat", phone: "9820112266", email: "suresh.bhat@example.com", address: "19 12th Main, Indiranagar, Bengaluru", userId: null, points: 65 },
  ];
  const custIds: string[] = [];
  for (const c of custSeeds) {
    const rec = await prisma.customer.upsert({
      where: { customerCode: c.code },
      update: {},
      create: {
        customerCode: c.code,
        fullName: c.name,
        phone: c.phone,
        email: c.email,
        address: c.address,
        loyaltyPoints: c.points,
        creditLimit: 5000,
        userId: c.userId,
        medicalNotes: "Synthetic demo profile — no real PHI.",
      },
    });
    custIds.push(rec.id);
  }

  // 11. Historical & Today's Sales (so charts & P&L are populated from real DB rows!)
  const existingSales = await prisma.sale.count();
  if (existingSales === 0) {
    const cashierId = adminId;
    const pharmacistId = adminId;
    const hqBatches = await prisma.medicineBatch.findMany({
      where: { branchId: hq.id, status: "ACTIVE" },
      include: { medicine: true },
    });
    const puneBatches = await prisma.medicineBatch.findMany({
      where: { branchId: pune.id, status: "ACTIVE" },
      include: { medicine: true },
    });

    const daysAgoList = [28, 22, 16, 12, 9, 6, 4, 2, 1, 0, 0, 0];
    for (let i = 0; i < daysAgoList.length; i++) {
      const daysAgo = daysAgoList[i];
      const saleDate = new Date(now.getTime() - daysAgo * 86400000);
      const isPune = i % 4 === 1;
      const targetBranch = isPune ? pune : hq;
      const pool = isPune ? puneBatches : hqBatches;
      const b1 = pool[i % pool.length];
      const b2 = pool[(i + 3) % pool.length];
      const qty1 = 3 + (i % 4);
      const qty2 = 2 + (i % 3);

      const line1Gross = roundMoney(Number(b1.sellingPrice) * qty1);
      const line2Gross = roundMoney(Number(b2.sellingPrice) * qty2);
      const subtotal = roundMoney(line1Gross + line2Gross);
      const taxable1 = roundMoney(line1Gross / (1 + Number(b1.gstRate) / 100));
      const taxable2 = roundMoney(line2Gross / (1 + Number(b2.gstRate) / 100));
      const gst1 = computeGstSplit(taxable1, Number(b1.gstRate), false);
      const gst2 = computeGstSplit(taxable2, Number(b2.gstRate), false);
      const taxableAmount = roundMoney(taxable1 + taxable2);
      const cgstAmount = roundMoney(gst1.cgst + gst2.cgst);
      const sgstAmount = roundMoney(gst1.sgst + gst2.sgst);
      const totalAmount = roundMoney(taxableAmount + cgstAmount + sgstAmount);
      const method = i % 3 === 0 ? "UPI" : i % 3 === 1 ? "CARD" : "CASH";
      const invNo = `INV-26${String(1001 + i)}`;

      const sale = await prisma.sale.create({
        data: {
          invoiceNumber: invNo,
          branchId: targetBranch.id,
          customerId: custIds[i % custIds.length],
          cashierId,
          pharmacistId,
          saleDate,
          subtotal,
          discountAmount: 0,
          taxableAmount,
          cgstAmount,
          sgstAmount,
          igstAmount: 0,
          totalAmount,
          paidAmount: totalAmount,
          paymentStatus: "PAID",
          paymentMethod: method,
          status: "COMPLETED",
          items: {
            create: [
              {
                medicineId: b1.medicineId,
                batchId: b1.id,
                quantity: qty1,
                mrp: b1.mrp,
                unitPrice: b1.sellingPrice,
                costPrice: b1.purchasePrice,
                gstRate: b1.gstRate,
                taxAmount: gst1.totalTax,
                lineTotal: roundMoney(taxable1 + gst1.totalTax),
              },
              {
                medicineId: b2.medicineId,
                batchId: b2.id,
                quantity: qty2,
                mrp: b2.mrp,
                unitPrice: b2.sellingPrice,
                costPrice: b2.purchasePrice,
                gstRate: b2.gstRate,
                taxAmount: gst2.totalTax,
                lineTotal: roundMoney(taxable2 + gst2.totalTax),
              },
            ],
          },
        },
      });

      await prisma.payment.create({
        data: {
          paymentNumber: `PAY-26${String(1001 + i)}`,
          direction: "INBOUND",
          referenceType: "SALE",
          saleId: sale.id,
          customerId: custIds[i % custIds.length],
          branchId: targetBranch.id,
          method,
          amount: totalAmount,
          status: "COMPLETED",
          recordedById: cashierId,
          paymentDate: saleDate,
        },
      });
    }
  }

  // 12. Purchase Orders, Expenses, Open Cash Register, Notifications & Settings
  const existingPos = await prisma.purchaseOrder.count();
  if (existingPos === 0) {
    await prisma.purchaseOrder.create({
      data: {
        poNumber: "PO-260101",
        branchId: hq.id,
        supplierId: sup1,
        status: "ORDERED",
        orderDate: new Date(now.getTime() - 2 * 86400000),
        expectedDate: new Date(now.getTime() + 3 * 86400000),
        subtotal: 24500,
        taxAmount: 2940,
        totalAmount: 27440,
        notes: "Monthly chronic care replenishment",
        createdById: adminId,
        items: {
          create: [
            {
              medicineId: medRecords[8].id,
              orderedQty: 30,
              unitCost: 690,
              mrp: 975,
              sellingPrice: 920,
              gstRate: 12,
              taxAmount: 2484,
              lineTotal: 23184,
            },
            {
              medicineId: medRecords[0].id,
              orderedQty: 180,
              unitCost: 21,
              mrp: 34,
              sellingPrice: 32,
              gstRate: 12,
              taxAmount: 453.6,
              lineTotal: 4233.6,
            },
          ],
        },
      },
    });
  }

  const existingExpenses = await prisma.expense.count();
  if (existingExpenses === 0) {
    const accId = adminId;
    await prisma.expense.createMany({
      data: [
        {
          expenseNumber: "EXP-2601",
          branchId: hq.id,
          category: "Facility Rent",
          description: "Bandra Flagship dispensary monthly lease",
          amount: 45000,
          paymentMethod: "BANK_TRANSFER",
          expenseDate: new Date(now.getFullYear(), now.getMonth(), 2),
          vendorName: "Horizon Commercial Estates",
          recordedById: accId,
        },
        {
          expenseNumber: "EXP-2602",
          branchId: hq.id,
          category: "Cold Chain & Utilities",
          description: "24x7 vaccine refrigerator power & HVAC",
          amount: 8400,
          paymentMethod: "UPI",
          expenseDate: new Date(now.getFullYear(), now.getMonth(), 4),
          vendorName: "Adani Electricity",
          recordedById: accId,
        },
      ],
    });
  }

  const openReg = await prisma.cashRegister.findFirst({ where: { branchId: hq.id, status: "OPEN" } });
  if (!openReg) {
    await prisma.cashRegister.create({
      data: {
        branchId: hq.id,
        openedById: adminId,
        openingCash: 5000,
        cashSales: 1450,
        expectedClosing: 6450,
        status: "OPEN",
        notes: "Morning shift counter #1",
      },
    });
  }

  const existingNotifs = await prisma.notification.count();
  if (existingNotifs === 0) {
    await prisma.notification.createMany({
      data: [
        {
          branchId: hq.id,
          type: "LOW_STOCK",
          severity: "CRITICAL",
          title: "Low stock: Accu-Chek Active Strips",
          message: "Only 12 boxes left at Bandra HQ (reorder level: 30).",
        },
        {
          branchId: hq.id,
          type: "NEAR_EXPIRY",
          severity: "WARNING",
          title: "Batch B-NEAR-18D expires in 18 days",
          message: "Augmentin 625 Duo (24 strips) requires FEFO priority or supplier return.",
        },
        {
          branchId: hq.id,
          type: "PAYMENT_DUE",
          severity: "INFO",
          title: "Supplier payable reminder",
          message: "MedLine Wholesale Distributors balance due: ₹48,500.00.",
        },
      ],
    });
  }

  const settingsSeeds = [
    { key: "company_name", value: "MEDICORE PHARMACY ENTERPRISES PVT LTD", category: "GENERAL" },
    { key: "default_currency", value: "INR", category: "FINANCE" },
    { key: "default_gst_mode", value: "INTRA_STATE_CGST_SGST", category: "TAX" },
    { key: "expiry_alert_window_days", value: "90", category: "COMPLIANCE" },
    { key: "enforce_fefo_dispensing", value: "true", category: "COMPLIANCE" },
  ];
  for (const s of settingsSeeds) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      update: {},
      create: s,
    });
  }

  console.log("[SEED] Completed successfully.");
}

main()
  .catch((e) => {
    console.error("[SEED] Error:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
