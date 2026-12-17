// One atomic statement: preserve existing configuration operators (including
// custom roles), enable reception, and never restore a later revocation.
// Assignment routes still require api:ota:bookings independently.
export const CHANNEX_ASSIGNMENT_PERMISSION_SEED_SQL = `
  WITH first_seed AS (
    INSERT INTO resource_permission_seeds (resource_key)
    VALUES ('api:ota:assignmentExceptions')
    ON CONFLICT DO NOTHING
    RETURNING resource_key
  ), operators AS (
    SELECT role FROM role_permissions WHERE resource_key = 'api:ota:config'
    UNION SELECT 'admin'
    UNION SELECT 'reception'
  )
  INSERT INTO role_permissions (role, resource_key)
  SELECT operators.role, first_seed.resource_key FROM operators CROSS JOIN first_seed
  ON CONFLICT DO NOTHING
`;
