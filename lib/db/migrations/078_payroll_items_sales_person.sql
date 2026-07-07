-- Newly created NS payroll items: Sales Person (regular) + OT Sales Person.

INSERT INTO netsuite_payroll_items (internal_id, name, item_type, master_pay_code) VALUES
  (115, 'Sales Person',    'Wage', 'Regular'),
  (116, 'OT Sales Person', 'Wage', 'Overtime Premium')
ON CONFLICT (internal_id) DO UPDATE SET
  name = EXCLUDED.name,
  item_type = EXCLUDED.item_type,
  master_pay_code = EXCLUDED.master_pay_code,
  updated_at = NOW();
