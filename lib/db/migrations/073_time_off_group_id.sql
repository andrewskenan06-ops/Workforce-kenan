-- 073_time_off_group_id.sql
--
-- Mixed PTO/Unpaid time-off requests submit one row per contiguous-kind
-- span (a single row can only carry one leave_type). group_id ties those
-- spans back together so the employee + admin UIs can render them as a
-- single grouped request. NULL means the request was submitted on its
-- own; rows sharing the same UUID were submitted as a single intent.

ALTER TABLE workforce_time_off_requests
  ADD COLUMN IF NOT EXISTS group_id uuid;

CREATE INDEX IF NOT EXISTS workforce_time_off_requests_group_id_idx
  ON workforce_time_off_requests (group_id)
  WHERE group_id IS NOT NULL;
