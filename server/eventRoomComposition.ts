// Bootstrap only unconfigured, unambiguous hotel spaces. Persist IDs so room
// renaming cannot change which physical wings a combined booking occupies.
export const EVENT_ROOM_COMPOSITION_SQL = `WITH named AS (
  SELECT id, btrim(regexp_replace(lower(btrim(name)), '^(sal[oó]n[[:space:]]+|ala[[:space:]]+)+', '')) AS label
  FROM event_rooms WHERE is_active='true' AND id NOT LIKE 'restaurant-event-area-%'
), parts AS (
  SELECT array_agg(id ORDER BY label) AS ids FROM named WHERE label IN ('mitre','rivadavia')
  HAVING count(*)=2 AND count(DISTINCT label)=2
) UPDATE event_rooms r SET component_room_ids=parts.ids FROM parts
  WHERE r.component_room_ids IS NULL AND r.id IN (SELECT id FROM named WHERE label='parque urquiza')`;
