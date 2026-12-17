// Correct only the obsolete initial values. The audit marker makes this a
// one-time change, so a later explicit configuration survives every restart.
export const BOOKING_HOTEL_INFO_CORRECTION_SQL = `
DO $correction$
DECLARE changes jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('booking-hotel-info-20261217'));
  IF EXISTS (SELECT 1 FROM audit_logs WHERE entity_type='system_settings'
    AND entity_id='booking-hotel-info-20261217') THEN RETURN; END IF;
  WITH previous AS (
    SELECT id,key,value FROM system_settings WHERE
      (key='check_out_time' AND btrim(value) IN ('11:00','')) OR
      (key='hotel_address' AND btrim(value) IN ('',
        'Alameda de la Federacion 343, Parana, Entre Rios',
        'Alameda de la Federación 343, Paraná, Entre Ríos'))
    FOR UPDATE
  ), corrected AS (
    UPDATE system_settings current SET value=CASE previous.key
      WHEN 'check_out_time' THEN '10:00'
      ELSE 'Alameda de la Federación 698, Paraná, Entre Ríos' END,
      updated_at=now(),updated_by='migration:booking-hotel-info-20261217'
    FROM previous WHERE current.id=previous.id
    RETURNING current.key,previous.value AS before,current.value AS after
  ) SELECT COALESCE(jsonb_agg(to_jsonb(corrected)),'[]'::jsonb) INTO changes FROM corrected;
  INSERT INTO audit_logs(user_name,action,module,entity_type,entity_id,description,details,timestamp)
    VALUES('Sistema','update','settings','system_settings','booking-hotel-info-20261217',
      'Corrección solicitada de dirección del hotel y horario de check-out',
      jsonb_build_object('version',1,'changes',changes)::text,now());
END $correction$;
`;
