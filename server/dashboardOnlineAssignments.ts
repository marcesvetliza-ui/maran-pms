import type {Express} from 'express';
import type {Pool} from 'pg';
import {requireAuth} from './auth';
import {hasPermission} from './permissions';
import {channexAccess} from './channex/access';
import {PRODUCTION_URL} from './channex/connectionPolicy';
import {latestInboundRevisionOrder} from './channex/inbox';
import type {DashboardOnlineAssignments,OnlineAssignmentQueue} from '@shared/dashboardOnlineAssignments';

// The summary reads persisted queues only. It never fetches the channel feed,
// acknowledges revisions, creates reservations or changes inventory/sales.
export async function otaAssignmentQueue(pool:Pool):Promise<OnlineAssignmentQueue> {
  const result=await pool.query(`WITH ranked AS (
    SELECT v.*,row_number() OVER(PARTITION BY connection_id,(booking_id IS NULL),COALESCE(booking_id,revision_id)
      ORDER BY ${latestInboundRevisionOrder}) AS position
    FROM channex_inbound_revisions v JOIN channex_connections c ON c.id=v.connection_id
    WHERE c.environment='real' AND c.base_url=$1
  ), candidates AS (
    SELECT revision_id AS id,connection_id AS "connectionId",
      COALESCE(NULLIF(payload#>>'{attributes,ota_name}',''),'OTA') AS channel,
      COALESCE(payload#>>'{attributes,ota_reservation_code}',payload#>>'{attributes,unique_id}',booking_id) AS reference,
      concat_ws(' ',payload#>>'{attributes,customer,name}',payload#>>'{attributes,customer,surname}') AS guest,
      payload#>>'{attributes,arrival_date}' AS arrival,payload#>>'{attributes,departure_date}' AS departure,
      CASE WHEN jsonb_typeof(payload#>'{attributes,rooms}')='array' THEN jsonb_array_length(payload#>'{attributes,rooms}') END AS rooms
    FROM ranked v WHERE position=1 AND booking_id IS NOT NULL AND status IN('pending','review')
      AND payload#>>'{attributes,status}' IN('new','modified')
      AND COALESCE(review_code,'') NOT IN('INVALID_REVISION','WRONG_PROPERTY','REVISION_ID_COLLISION','MASKED_GUEST_DATA')
      AND NOT EXISTS(SELECT 1 FROM channex_inbound_rooms link WHERE link.connection_id=v.connection_id AND link.booking_id=v.booking_id)
      AND NOT EXISTS(SELECT 1 FROM reservations r WHERE r.external_reservation_id=v.booking_id)
  ), preview AS (SELECT * FROM candidates ORDER BY arrival NULLS LAST,reference,id LIMIT 10)
  SELECT (SELECT count(*)::int FROM candidates) AS total,
    COALESCE((SELECT jsonb_agg(preview ORDER BY arrival NULLS LAST,reference,id) FROM preview),'[]'::jsonb) AS items`,[PRODUCTION_URL]);
  return result.rows[0];
}

export async function motorAssignmentQueue(pool:Pool):Promise<OnlineAssignmentQueue> {
  // Web bookings have a provisional room already. Pending status, rather
  // than room_id IS NULL, is the existing assignment queue's criterion.
  const result=await pool.query(`WITH candidates AS (
    SELECT r.id,'Motor de reservas'::text AS channel,r.reservation_code AS reference,
      concat_ws(' ',g.first_name,g.last_name) AS guest,r.check_in_date::text AS arrival,r.check_out_date::text AS departure,1 AS rooms
    FROM reservations r LEFT JOIN guests g ON g.id=r.guest_id
    WHERE r.source='web' AND r.status='pending'
  ), preview AS (SELECT * FROM candidates ORDER BY arrival,reference,id LIMIT 10)
  SELECT (SELECT count(*)::int FROM candidates) AS total,
    COALESCE((SELECT jsonb_agg(preview ORDER BY arrival,reference,id) FROM preview),'[]'::jsonb) AS items`);
  return result.rows[0];
}

export function registerDashboardOnlineAssignments(app:Express,pool:Pool) {
  app.get('/api/dashboard/unassigned-online',requireAuth,async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    try {
      const access=await channexAccess(req.user!.id);
      const motor=hasPermission(req.user!.role,'sidebar:/admin/booking-engine');
      if(!access.read&&!motor)return res.status(403).json({error:'No tenés permiso para consultar estas reservas.'});
      const guarded=async(load:()=>Promise<OnlineAssignmentQueue>):Promise<OnlineAssignmentQueue>=>{
        try{return await load();}catch{return {total:null,items:[],error:'No se pudo consultar esta bandeja.'};}
      };
      const [otaQueue,motorQueue]=await Promise.all([access.read?guarded(()=>otaAssignmentQueue(pool)):null,motor?guarded(()=>motorAssignmentQueue(pool)):null]);
      const result:DashboardOnlineAssignments={ota:otaQueue,motor:motorQueue};
      res.json(result);
    }catch{res.status(503).json({error:'No se pudieron consultar las reservas pendientes de asignar.'});}
  });
}
