import { closeConnections, db } from '../config/db';

const SEEDED_RFI_NOS = [
  'PKG1/EMB/0001',
  'PKG1/EMB/0002',
  'PKG1/SUB/0001',
  'PKG1/SUB/0002',
  'PKG1/GSB/0001',
  'PKG1/GSB/0002',
  'PKG1/GSB/0003',
  'PKG1/WMM/0001',
  'PKG1/WMM/0002',
  'PKG1/DBM/0001',
];

async function resetDemo(): Promise<void> {
  await db.migrate.latest();

  // Remove non-seeded RFIs (child revisions first due to parent_rfi_id FK; rfi_approved_ranges cascades)
  await db('rfis').whereNotIn('rfi_no', SEEDED_RFI_NOS).whereNotNull('parent_rfi_id').del();
  await db('rfis').whereNotIn('rfi_no', SEEDED_RFI_NOS).del();

  // Re-run idempotent seed (restores any missing seeded rows and resets rfi_counters)
  await db.seed.run();
  console.log('Demo data reset complete.');
}

resetDemo()
  .catch((err) => {
    console.error('Failed to reset demo data:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeConnections();
  });
