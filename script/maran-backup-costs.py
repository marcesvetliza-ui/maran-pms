#!/usr/bin/env python3
"""Offline estimate. Never queries billing, activates a job or reads a secret."""
import argparse
import json
import math

parser=argparse.ArgumentParser()
parser.add_argument('--days',type=int,choices=[28,29,30,31],default=30)
args=parser.parse_args()
days=args.days;copies=checks=2*days
copy_bytes=14721036+2032
initial_bytes=14723176
bucket_cap=5*1024**3
average_peak=initial_bytes+2*copy_bytes*(days+1)/2
class_a=copies*5+checks # four PUT and one LIST per copy, one LIST per monitor
class_b=copies*4+checks
out={
 'status':'PREPARED_NOT_ACTIVATED','days':days,'scheduled_copies':copies,'external_checks':checks,
 'measurement':{'copy_encrypted_plus_manifest_bytes':copy_bytes,'initial_bucket_bytes':initial_bytes,
   'single_measured_capture_seconds':7.385,'single_measurement_is_not_a_cpu_or_growth_profile':True},
 'projected_at_measured_size':{'end_bucket_gb_decimal':(initial_bytes+copies*copy_bytes)/1e9,
   'first_month_average_daily_peak_gb':average_peak/1e9,'origin_upload_gb':copies*copy_bytes/1e9,
   'r2_class_a_operations':class_a,'r2_class_b_operations':class_b,
   'email_notice_maximum':4*days,'capture_wall_hours_at_one_measured_runtime':copies*7.385/3600},
 'unattended_limits':{'copy_bytes':64*1024**2,'source_database_bytes':256*1024**2,
   'source_files_bytes':32*1024**2,'bucket_bytes':bucket_cap,'warning_bytes':4*1024**3,
   'attempts_including_manual_per_argentina_day':3,'automatic_slots_per_day':2,
   'origin_upload_gb_month_cap_including_manifest':copies*(64*1024**2+32768)/1e9,
   'capture_wall_hours_cap':copies*600/3600,'external_runner_minutes_cap':checks*5,
   'r2_class_a_conservative_operation_cap':copies*16+checks*20,
   'r2_class_b_operation_cap':copies*4+checks,
   'automatic_deletion':False},
 'r2_standard_scenarios_usd':{
   'sufficient_remaining_account_free_allowance':0,
   'first_month_no_remaining_allowance_rounding_current_storage_rate':round(math.ceil(average_peak/1e9)*0.015+4.50+0.36,4),
   'whole_bucket_cap_no_remaining_allowance_rounding_current_storage_rate':round(math.ceil(bucket_cap/1e9)*0.015+4.50+0.36,4),
   'whole_bucket_cap_no_remaining_allowance_rounding_transition_storage_rate':round(math.ceil(bucket_cap/1e9)*0.0185+4.50+0.36,4),
   'egress_from_r2':0,'taxes_excluded':True},
 'github':{'repository_visibility_observed':'public','standard_linux_runner_compute_usd':0,
   'metadata_artifacts_retention_days':7,'shared_artifact_allowance_not_audited':True},
 'railway_and_email':{'new_service_or_plan_proposed':False,
   'railway_incremental_usd':None,'resend_incremental_usd':None,
   'reason':'Effective account rates, included allowances and incremental CPU/RAM have not been verified.',
   'railway_formula':'origin_upload_GB * effective_egress_USD_GB + incremental_CPU_hours * effective_CPU_USD_hour + incremental_RAM_GB_hours * effective_RAM_USD_GB_hour + any billable DB traffic or temporary-volume increment',
   'email_formula':'Up to 4 notices/day, charged against the existing Resend account allowance; no attachments.'},
 'total_incremental_usd':None,
 'notes':['Manual copies, restores, baseline hosting and other account workloads are excluded.',
  'The USD 5 R2 account budget alert is a notification, not a global spending cut-off.',
  'A full bucket stops future uploads; it does not delete earlier copies.',
  'Projected size assumes no growth. The first-month projection does not imply automatic retention or deletion.']}
print(json.dumps(out,indent=2,ensure_ascii=False))
