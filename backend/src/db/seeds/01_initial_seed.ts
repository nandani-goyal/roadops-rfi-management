import bcrypt from 'bcrypt';
import type { Knex } from 'knex';

const DEMO_PASSWORD = 'Password@123';
const BCRYPT_ROUNDS = 10;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

function firstOfMonthUtc(monthsAgo: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
  return d.toISOString().slice(0, 10);
}

export async function seed(knex: Knex): Promise<void> {
  // 1. Layers (ordered bottom to top)
  const layerSeed = [
    { name: 'Embankment', code: 'EMB', sequence: 1 },
    { name: 'Subgrade', code: 'SUB', sequence: 2 },
    { name: 'GSB', code: 'GSB', sequence: 3 },
    { name: 'WMM', code: 'WMM', sequence: 4 },
    { name: 'DBM', code: 'DBM', sequence: 5 },
    { name: 'BC', code: 'BC', sequence: 6 },
  ];

  await knex('layers').insert(layerSeed).onConflict('name').merge(['sequence', 'code']);

  const layers = await knex<{ id: number; name: string }>('layers').select('id', 'name');
  const layerByName = new Map(layers.map((l) => [l.name, l.id]));

  // 2. Layer wait rules (GSB = 24h, DBM = 72h, others = 0h)
  const waitHoursByLayer: Record<string, number> = {
    Embankment: 0,
    Subgrade: 0,
    GSB: 24,
    WMM: 0,
    DBM: 72,
    BC: 0,
  };

  const waitRules = layers.map((layer) => ({
    layer_id: layer.id,
    wait_hours: waitHoursByLayer[layer.name] ?? 0,
  }));

  await knex('layer_wait_rules').insert(waitRules).onConflict('layer_id').merge(['wait_hours']);

  // 3. Demo users (idempotent upsert by email)
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, BCRYPT_ROUNDS);
  const userSeed = [
    {
      name: 'Demo Admin',
      email: 'admin@demo.com',
      password_hash: passwordHash,
      role: 'admin',
      company: null,
    },
    {
      name: 'Demo PM',
      email: 'pm@demo.com',
      password_hash: passwordHash,
      role: 'pm',
      company: null,
    },
    {
      name: 'Engineer One',
      email: 'eng1@demo.com',
      password_hash: passwordHash,
      role: 'engineer',
      company: null,
    },
    {
      name: 'Engineer Two',
      email: 'eng2@demo.com',
      password_hash: passwordHash,
      role: 'engineer',
      company: null,
    },
    {
      name: 'Contractor One',
      email: 'contractor1@demo.com',
      password_hash: passwordHash,
      role: 'contractor',
      company: 'Apex Roads Pvt Ltd',
    },
    {
      name: 'Contractor Two',
      email: 'contractor2@demo.com',
      password_hash: passwordHash,
      role: 'contractor',
      company: 'Horizon Infra Ltd',
    },
  ];

  await knex('users')
    .insert(userSeed)
    .onConflict('email')
    .merge(['name', 'password_hash', 'role', 'company']);

  const users = await knex<{ id: number; email: string }>('users').select('id', 'email');
  const userByEmail = new Map(users.map((u) => [u.email, u.id]));

  const eng1Id = userByEmail.get('eng1@demo.com')!;
  const eng2Id = userByEmail.get('eng2@demo.com')!;
  const contractor1Id = userByEmail.get('contractor1@demo.com')!;
  const contractor2Id = userByEmail.get('contractor2@demo.com')!;

  // 4. Packages PKG1 and PKG2 (0 to 20000 m)
  const packageSeed = [
    {
      code: 'PKG1',
      name: 'Package 1 (0+000 to 20+000)',
      start_m: 0,
      end_m: 20000,
      contractor_id: contractor1Id,
    },
    {
      code: 'PKG2',
      name: 'Package 2 (0+000 to 20+000)',
      start_m: 0,
      end_m: 20000,
      contractor_id: contractor2Id,
    },
  ];

  await knex('packages')
    .insert(packageSeed)
    .onConflict('code')
    .merge(['name', 'start_m', 'end_m', 'contractor_id']);

  const packages = await knex<{ id: number; code: string }>('packages').select('id', 'code');
  const pkgByCode = new Map(packages.map((p) => [p.code, p.id]));

  const pkg1Id = pkgByCode.get('PKG1')!;
  const pkg2Id = pkgByCode.get('PKG2')!;

  // 5. Engineer-package assignments (eng1 -> PKG1; eng2 -> PKG1 & PKG2)
  await knex('engineer_packages')
    .insert([
      { engineer_id: eng1Id, package_id: pkg1Id },
      { engineer_id: eng2Id, package_id: pkg1Id },
      { engineer_id: eng2Id, package_id: pkg2Id },
    ])
    .onConflict(['engineer_id', 'package_id'])
    .ignore();

  // 6. Sample RFIs for PKG1
  // Scenario:
  // - Embankment and Subgrade Approved over 0-12000 (covering 10000-11000)
  // - GSB Approved on 10000-10500 and 10700-11000 (intentional 10500-10700 gap)
  // - Some approvals older than 30 days
  // - One RFI submitted > 48h ago and still uninspected
  // - Additional RFIs in Submitted, Scheduled, Rejected statuses
  const rfiSeed = [
    {
      rfi_no: 'PKG1/EMB/0001',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('Embankment')!,
      start_m: 0,
      end_m: 6000,
      status: 'Approved',
      contractor_id: contractor1Id,
      engineer_id: eng1Id,
      description: 'Embankment compaction stretch 0+000 to 6+000',
      remarks: 'MDD & moisture verified',
      submitted_at: daysAgo(48),
      scheduled_at: daysAgo(47),
      inspected_at: daysAgo(46),
      decided_at: daysAgo(45),
    },
    {
      rfi_no: 'PKG1/EMB/0002',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('Embankment')!,
      start_m: 6000,
      end_m: 12000,
      status: 'Approved',
      contractor_id: contractor1Id,
      engineer_id: eng1Id,
      description: 'Embankment compaction stretch 6+000 to 12+000',
      remarks: 'Approved after FDT',
      submitted_at: daysAgo(37),
      scheduled_at: daysAgo(36),
      inspected_at: daysAgo(35),
      decided_at: daysAgo(34),
    },
    {
      rfi_no: 'PKG1/SUB/0001',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('Subgrade')!,
      start_m: 0,
      end_m: 6000,
      status: 'Approved',
      contractor_id: contractor1Id,
      engineer_id: eng2Id,
      description: 'Subgrade top 500mm 0+000 to 6+000',
      remarks: 'CBR & density pass',
      submitted_at: daysAgo(35),
      scheduled_at: daysAgo(34),
      inspected_at: daysAgo(33),
      decided_at: daysAgo(32),
    },
    {
      rfi_no: 'PKG1/SUB/0002',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('Subgrade')!,
      start_m: 6000,
      end_m: 12000,
      status: 'Approved',
      contractor_id: contractor1Id,
      engineer_id: eng1Id,
      description: 'Subgrade top 500mm 6+000 to 12+000',
      remarks: 'Approved',
      submitted_at: daysAgo(22),
      scheduled_at: daysAgo(21),
      inspected_at: daysAgo(20),
      decided_at: daysAgo(19),
    },
    {
      rfi_no: 'PKG1/GSB/0001',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('GSB')!,
      start_m: 0,
      end_m: 5000,
      status: 'Approved',
      contractor_id: contractor1Id,
      engineer_id: eng1Id,
      description: 'GSB layer 0+000 to 5+000',
      remarks: 'Gradation within limits',
      submitted_at: daysAgo(34),
      scheduled_at: daysAgo(33),
      inspected_at: daysAgo(32),
      decided_at: daysAgo(31),
    },
    {
      rfi_no: 'PKG1/GSB/0002',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('GSB')!,
      start_m: 10000,
      end_m: 10500,
      status: 'Approved',
      contractor_id: contractor1Id,
      engineer_id: eng1Id,
      description: 'GSB layer 10+000 to 10+500',
      remarks: 'Approved before culvert gap',
      submitted_at: daysAgo(10),
      scheduled_at: daysAgo(9),
      inspected_at: daysAgo(8),
      decided_at: daysAgo(7),
    },
    {
      rfi_no: 'PKG1/GSB/0003',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('GSB')!,
      start_m: 10700,
      end_m: 11000,
      status: 'Approved',
      contractor_id: contractor1Id,
      engineer_id: eng2Id,
      description: 'GSB layer 10+700 to 11+000',
      remarks: 'Approved after culvert gap (10500-10700 pending)',
      submitted_at: daysAgo(8),
      scheduled_at: daysAgo(7),
      inspected_at: daysAgo(6),
      decided_at: daysAgo(5),
    },
    {
      rfi_no: 'PKG1/WMM/0001',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('WMM')!,
      start_m: 0,
      end_m: 2000,
      status: 'Submitted',
      contractor_id: contractor1Id,
      engineer_id: eng1Id,
      description: 'WMM laying & compaction 0+000 to 2+000',
      remarks: null,
      submitted_at: hoursAgo(72),
      scheduled_at: null,
      inspected_at: null,
      decided_at: null,
    },
    {
      rfi_no: 'PKG1/WMM/0002',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('WMM')!,
      start_m: 2000,
      end_m: 3500,
      status: 'Scheduled',
      contractor_id: contractor1Id,
      engineer_id: eng2Id,
      description: 'WMM laying & compaction 2+000 to 3+500',
      remarks: 'Inspection scheduled for tomorrow',
      submitted_at: hoursAgo(20),
      scheduled_at: hoursFromNow(16),
      inspected_at: null,
      decided_at: null,
    },
    {
      rfi_no: 'PKG1/DBM/0001',
      revision: 0,
      package_id: pkg1Id,
      layer_id: layerByName.get('DBM')!,
      start_m: 0,
      end_m: 1000,
      status: 'Rejected',
      contractor_id: contractor1Id,
      engineer_id: eng1Id,
      description: 'DBM trial stretch 0+000 to 1+000',
      remarks: 'Core density below specification; rework required',
      submitted_at: daysAgo(12),
      scheduled_at: daysAgo(11),
      inspected_at: daysAgo(10),
      decided_at: daysAgo(10),
    },
  ];

  await knex('rfis').insert(rfiSeed).onConflict(['rfi_no', 'revision']).ignore();

  // 7. Monthly plan for PKG1 across the last 3 months for all layers
  const plannedKmByLayer: Record<string, string> = {
    Embankment: '4.000',
    Subgrade: '3.500',
    GSB: '3.000',
    WMM: '2.500',
    DBM: '2.000',
    BC: '1.500',
  };

  const monthlyPlanRows: Array<{
    package_id: number;
    layer_id: number;
    month: string;
    planned_km: string;
  }> = [];

  for (const monthsAgo of [2, 1, 0]) {
    const month = firstOfMonthUtc(monthsAgo);
    for (const layer of layers) {
      monthlyPlanRows.push({
        package_id: pkg1Id,
        layer_id: layer.id,
        month,
        planned_km: plannedKmByLayer[layer.name] ?? '1.000',
      });
    }
  }

  await knex('monthly_plan')
    .insert(monthlyPlanRows)
    .onConflict(['package_id', 'layer_id', 'month'])
    .ignore();

  // 8. Initialize RFI counters from seeded RFIs (idempotent)
  await knex.raw(`
    INSERT INTO rfi_counters (package_id, layer_id, last_seq)
    SELECT
      package_id,
      layer_id,
      COALESCE(MAX(CAST(split_part(rfi_no, '/', 3) AS INTEGER)), 0)
    FROM rfis
    WHERE rfi_no ~ '^[^/]+/[^/]+/[0-9]+$'
    GROUP BY package_id, layer_id
    ON CONFLICT (package_id, layer_id)
    DO UPDATE SET last_seq = GREATEST(rfi_counters.last_seq, EXCLUDED.last_seq);
  `);

  // 9. Ensure seeded Approved RFIs exist in rfi_approved_ranges (idempotent)
  await knex.raw(`
    INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, start_m, end_m, approved_at)
    SELECT id, package_id, layer_id, start_m, end_m, COALESCE(decided_at, created_at)
    FROM rfis
    WHERE status = 'Approved'
      AND NOT EXISTS (
        SELECT 1 FROM rfi_approved_ranges ar WHERE ar.rfi_id = rfis.id
      );
  `);
}
