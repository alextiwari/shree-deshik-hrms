-- Base configuration required for a fresh installation. These are editable starting
-- points, NOT company policy: the Super Admin can change or replace every value.
-- Roles: permissions are synced from shared/src/index.ts on backend start.
INSERT INTO roles(key, name, is_system) VALUES
 ('super_admin','Super Admin',true),('hr_manager','HR Manager',true),('accountant','Accountant',true),
 ('site_manager','Site Manager',true),('department_head','Department Head',true),('employee','Employee',true);

INSERT INTO companies(name, legal_name) VALUES ('Shree Deshik Infra', 'Shree Deshik Infra');
INSERT INTO branding(id, company_name, tagline) VALUES (1, 'Shree Deshik Infra', 'YOUR FUTURE, OUR FOUNDATION');

INSERT INTO leave_types(code, name, is_paid, deducts_balance, annual_quota, allow_half_day, allow_hourly, requires_attachment) VALUES
 ('CL','Casual Leave',true,true,0,true,false,false),
 ('SL','Sick Leave',true,true,0,true,false,false),
 ('EL','Earned Leave',true,true,0,true,false,false),
 ('EMG','Emergency Leave',true,true,0,true,true,false),
 ('LWP','Leave Without Pay',false,false,0,true,true,false),
 ('PERM','Hourly Permission',true,false,0,false,true,false);

INSERT INTO expense_categories(code, name, requires_receipt) VALUES
 ('PETROL','Petrol',true),('DIESEL','Diesel',true),('FOOD','Food',true),('TRAVEL','Travel',true),
 ('MATERIAL','Material Purchase',true),('MISC','Miscellaneous',true);

INSERT INTO asset_categories(code, name) VALUES
 ('LAPTOP','Laptop'),('DESKTOP','Desktop'),('MOBILE','Mobile'),('SIM','SIM Card'),('TABLET','Tablet'),
 ('VEHICLE','Vehicle'),('IDCARD','ID Card'),('TOOLS','Tools / Equipment'),('FURNITURE','Furniture'),('OTHER','Other');

INSERT INTO allowance_types(code, name, calc_method, default_amount, is_taxable) VALUES
 ('PETROL','Petrol / Fuel','per_km',0,false),('MOBILE','Mobile','fixed_monthly',0,true),('INTERNET','Internet','fixed_monthly',0,true),
 ('FOOD','Food','per_day',0,true),('TRAVEL','Travel','per_trip',0,false),('VEHICLE','Vehicle Maintenance','fixed_monthly',0,true),
 ('ACCOM','Accommodation','fixed_monthly',0,true),('SPECIAL','Special Allowance','fixed_monthly',0,true);

INSERT INTO reminder_rules(event_key, name, anchor, offset_minutes, repeat_count, repeat_every_minutes, skip_if_punched, skip_on_leave, escalate_to_manager) VALUES
 ('attendance_reminder','Attendance reminder before shift','shift_start',-10,1,5,true,true,false),
 ('late_alert','Late attendance alert','shift_start',15,0,5,true,true,true),
 ('break_alert','Break reminder','shift_start',240,0,5,false,true,false),
 ('duty_ending','Duty ending reminder','shift_end',-15,0,5,true,true,false);

INSERT INTO approval_workflows(request_type, name, mode, steps, notify) VALUES
 ('leave','Default leave approval','sequential','[{"approver":"reporting_manager"},{"approver":"hr"}]','["department_head"]'),
 ('expense','Default expense approval','sequential','[{"approver":"reporting_manager"},{"approver":"accountant"}]','[]'),
 ('attendance_correction','Default attendance correction','single','[{"approver":"reporting_manager"}]','["hr"]'),
 ('policy_change','Policy change approval','single','[{"approver":"super_admin"}]','[]');

INSERT INTO system_settings(key, value) VALUES
 ('timezone', '"Asia/Kolkata"'), ('tz_offset_minutes', '330'),
 ('gps', '{"ping_interval_sec": 120, "geofence_required_for_punch": false, "accuracy_tolerance_m": 50, "retention_days": 90}'),
 ('selfie', '{"required": false}'),
 ('uploads', '{"max_receipt_mb": 10, "max_audio_mb": 5}'),
 ('payroll', '{"payslip_footer": "This is a computer-generated payslip."}');
