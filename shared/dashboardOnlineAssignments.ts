export type OnlineAssignmentItem = {
  id: string;
  connectionId?: string;
  channel: string;
  reference: string;
  guest: string;
  arrival: string | null;
  departure: string | null;
  rooms: number | null;
};
export type OnlineAssignmentQueue = {total:number|null;items:OnlineAssignmentItem[];error?:string};
export type DashboardOnlineAssignments = {ota:OnlineAssignmentQueue|null;motor:OnlineAssignmentQueue|null};
